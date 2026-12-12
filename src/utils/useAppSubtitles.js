// ── App-owned subtitle layer (player) ────────────────────────────────────────
// The providers' own captions are often machine-made or out of sync, so the
// player can draw a subtitle the app fetched itself. This hook owns the whole
// feature: the search, the loaded cue list, the playback clock it is timed
// against, and the switch that turns the provider's captions off.
//
// Timing: the provider's <video> usually lives in a nested cross-origin frame,
// so the clock is read through the main process a few times per second and
// extrapolated in between, which keeps cue changes smooth without asking the
// guest for every frame.

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { storage, STORAGE_KEYS, secureStorage } from "./storage";
import { cuesAt, parseSubtitle, shiftCues } from "./subtitleCues.mjs";
import { rankSubtitles } from "./subtitleRank.mjs";

const POLL_MS = 250;
const RENDER_MS = 100;
const CAPTION_POLL_MS = 3000;
const MAX_OFFSET_MS = 20000;

function sameCues(a, b) {
  if (a === b) return true;
  if (!a || !b || a.length !== b.length) return false;
  for (let i = 0; i < a.length; i += 1) {
    if (a[i].start !== b[i].start || a[i].text !== b[i].text) return false;
  }
  return true;
}

/**
 * @param {object} options
 * @param {boolean} options.playing
 * @param {object} options.webviewRef       ref of the player <webview>
 * @param {object} [options.pipWebContentsIdRef] set while the pop-out is open
 * @param {boolean} [options.pipOpen]
 * @param {number|string} options.tmdbId
 * @param {"movie"|"tv"} options.mediaType
 * @param {number|null} [options.season]
 * @param {number|null} [options.episode]
 * @param {string} [options.playingRelease] label of the file that is playing,
 *   used to prefer subtitles made for that same release (the only way a
 *   subtitle is in sync without a hash match)
 */
export default function useAppSubtitles({
  playing,
  webviewRef,
  pipWebContentsIdRef,
  pipOpen = false,
  tmdbId,
  mediaType,
  season = null,
  episode = null,
  playingRelease = "",
}) {
  const [keys, setKeys] = useState({ subdl: null, wyzie: null });
  const [language, setLanguage] = useState(
    () => storage.get(STORAGE_KEYS.SUBTITLE_LANG) || "en",
  );
  const [excludeMachine, setExcludeMachine] = useState(true);
  const [rawResults, setRawResults] = useState(null);
  const [searching, setSearching] = useState(false);
  const [error, setError] = useState(null);
  const [loadingId, setLoadingId] = useState(null);
  const [active, setActive] = useState(null);
  const [serverSubsOff, setServerSubsOff] = useState(false);
  const [serverTracks, setServerTracks] = useState([]);
  const [serverTrack, setServerTrack] = useState(null);
  const [cues, setCues] = useState([]);
  const anchorRef = useRef(null);

  // Re-ordered whenever the playing file or the filters change, so the first
  // row is always the one that fits what is on screen.
  const results = useMemo(
    () =>
      rawResults
        ? rankSubtitles(rawResults, { excludeMachine, playingRelease })
        : null,
    [rawResults, excludeMachine, playingRelease],
  );

  useEffect(() => {
    let mounted = true;
    Promise.all([
      secureStorage.get(STORAGE_KEYS.SUBDL_API_KEY),
      secureStorage.get(STORAGE_KEYS.WYZIE_API_KEY),
    ]).then(([subdl, wyzie]) => {
      if (mounted) setKeys({ subdl: subdl || "", wyzie: wyzie || "" });
    });
    return () => {
      mounted = false;
    };
  }, []);

  // A subtitle belongs to one episode: never carry it into the next one.
  useEffect(() => {
    setActive(null);
    setRawResults(null);
    setError(null);
    setCues([]);
    setServerTracks([]);
    setServerTrack(null);
    anchorRef.current = null;
  }, [tmdbId, season, episode]);

  const shiftedCues = useMemo(
    () => (active ? shiftCues(active.cues, active.offsetMs / 1000) : []),
    [active],
  );

  const playerWebContentsId = useCallback(() => {
    if (pipWebContentsIdRef?.current != null) return null;
    const wv = webviewRef?.current;
    return wv?.getWebContentsId?.() ?? null;
  }, [webviewRef, pipWebContentsIdRef]);

  // ── Playback clock ────────────────────────────────────────────────────────
  useEffect(() => {
    if (!active || !playing || pipOpen) {
      anchorRef.current = null;
      setCues([]);
      return undefined;
    }
    let cancelled = false;

    const poll = async () => {
      const id = playerWebContentsId();
      if (id == null || !window.electron?.readVideoTime) return;
      try {
        const res = await window.electron.readVideoTime(id);
        if (cancelled || !res?.ok) return;
        anchorRef.current = {
          t: Number(res.currentTime) || 0,
          at: performance.now(),
          paused: !!res.paused,
          rate: Number(res.playbackRate) > 0 ? Number(res.playbackRate) : 1,
        };
      } catch {
        // a frame that is mid-navigation throws; the next poll recovers
      }
    };

    poll();
    const pollTimer = setInterval(poll, POLL_MS);
    const renderTimer = setInterval(() => {
      const anchor = anchorRef.current;
      if (!anchor) return;
      const now = anchor.paused
        ? anchor.t
        : anchor.t + ((performance.now() - anchor.at) / 1000) * anchor.rate;
      const list = cuesAt(shiftedCues, now);
      setCues((prev) => (sameCues(prev, list) ? prev : list));
    }, RENDER_MS);

    return () => {
      cancelled = true;
      clearInterval(pollTimer);
      clearInterval(renderTimer);
    };
  }, [active, playing, pipOpen, shiftedCues, playerWebContentsId]);

  // ── Provider captions ─────────────────────────────────────────────────────
  const setServerCaptions = useCallback(
    (off) => {
      setServerSubsOff(off);
      if (off) setServerTrack(null);
      const id = playerWebContentsId();
      if (id != null) {
        window.electron?.setProviderCaptions?.({
          webContentsId: id,
          enabled: !off,
        });
      }
    },
    [playerWebContentsId],
  );

  // The tracks the provider's own player ships for this file. They are timed
  // for it by construction, so they are offered next to the searched ones.
  const refreshServerTracks = useCallback(async () => {
    const id = playerWebContentsId();
    if (id == null || !window.electron?.listProviderCaptions) {
      setServerTracks([]);
      return;
    }
    try {
      const res = await window.electron.listProviderCaptions({
        webContentsId: id,
      });
      setServerTracks(Array.isArray(res?.tracks) ? res.tracks : []);
    } catch {
      setServerTracks([]);
    }
  }, [playerWebContentsId]);

  // One set of lines at a time: picking a server track drops the app's own.
  const selectServerTrack = useCallback((key) => {
    setActive(null);
    setCues([]);
    anchorRef.current = null;
    setServerSubsOff(false);
    setServerTrack(key || null);
  }, []);

  // A provider replaces its frames on a server switch, which drops what was
  // applied: re-assert the choice while the viewer keeps it.
  useEffect(() => {
    if (!playing || !serverTrack) return undefined;
    const apply = () => {
      const id = playerWebContentsId();
      if (id == null || !window.electron?.selectProviderCaption) return;
      window.electron.selectProviderCaption({ webContentsId: id, key: serverTrack });
    };
    apply();
    const timer = setInterval(apply, CAPTION_POLL_MS);
    return () => clearInterval(timer);
  }, [serverTrack, playing, playerWebContentsId]);

  // A provider replaces its frames on a server switch, which drops the injected
  // switch-off script: re-apply it while the viewer wants the captions off.
  useEffect(() => {
    if (!serverSubsOff || !playing) return undefined;
    const apply = () => {
      const id = playerWebContentsId();
      if (id == null) return;
      window.electron?.setProviderCaptions?.({ webContentsId: id, enabled: false });
    };
    apply();
    const timer = setInterval(apply, CAPTION_POLL_MS);
    return () => clearInterval(timer);
  }, [serverSubsOff, playing, playerWebContentsId]);

  // ── Search / load ─────────────────────────────────────────────────────────
  const search = useCallback(
    async (lang = language) => {
      if (!tmdbId || !window.electron?.searchSubtitles) return;
      setSearching(true);
      setError(null);
      try {
        const res = await window.electron.searchSubtitles({
          tmdbId,
          mediaType,
          season,
          episode,
          languages: lang,
          subdlApiKey: keys.subdl,
          wyzieApiKey: keys.wyzie,
          excludeMachine,
        });
        if (!res?.ok) {
          setError(res?.error || "Search failed");
          setRawResults([]);
          return;
        }
        setRawResults(res.results);
      } catch (e) {
        setError(e.message);
        setRawResults([]);
      } finally {
        setSearching(false);
      }
    },
    [tmdbId, mediaType, season, episode, language, keys, excludeMachine],
  );

  const load = useCallback(
    async (result) => {
      if (!result || !window.electron?.fetchSubtitleText) return false;
      setLoadingId(result.file_id);
      setError(null);
      try {
        const res = await window.electron.fetchSubtitleText({
          fileId: result.file_id,
          directUrl: result.direct_url,
          unpackUrl: result.unpack_url,
          language: result.language,
          encoding: result.encoding,
          season,
          episode,
        });
        if (!res?.ok) {
          setError(res?.error || "Could not load this subtitle");
          return false;
        }
        const parsed = parseSubtitle(res.text);
        if (!parsed.cues.length) {
          setError("This subtitle file has no readable cues");
          return false;
        }
        setActive({
          id: result.file_id,
          label: result.release || result.file_name || "",
          language: result.language || "",
          fileName: res.file_name || "",
          format: parsed.format,
          cues: parsed.cues,
          offsetMs: 0,
        });
        // Two sets of lines at once would be unreadable, so the provider's own
        // captions go off as soon as the app's are on.
        setServerCaptions(true);
        return true;
      } catch (e) {
        setError(e.message);
        return false;
      } finally {
        setLoadingId(null);
      }
    },
    [season, episode, setServerCaptions],
  );

  const clear = useCallback(() => {
    setActive(null);
    setCues([]);
    anchorRef.current = null;
  }, []);

  const shiftOffset = useCallback((deltaMs) => {
    setActive((prev) =>
      prev
        ? {
            ...prev,
            offsetMs: Math.max(
              -MAX_OFFSET_MS,
              Math.min(MAX_OFFSET_MS, prev.offsetMs + deltaMs),
            ),
          }
        : prev,
    );
  }, []);

  const resetOffset = useCallback(() => {
    setActive((prev) => (prev ? { ...prev, offsetMs: 0 } : prev));
  }, []);

  return {
    language,
    setLanguage,
    excludeMachine,
    setExcludeMachine,
    results,
    searching,
    error,
    setError,
    loadingId,
    active,
    cues,
    serverSubsOff,
    setServerCaptions,
    serverTracks,
    serverTrack,
    refreshServerTracks,
    selectServerTrack,
    keysLoaded: keys.subdl !== null && keys.wyzie !== null,
    hasKeys: !!(keys.subdl || keys.wyzie),
    search,
    load,
    clear,
    shiftOffset,
    resetOffset,
  };
}
