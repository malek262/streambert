import {
  useState,
  useEffect,
  useLayoutEffect,
  useRef,
  memo,
  useCallback,
  useMemo,
} from "react";
import {
  tmdbFetch,
  imgUrl,
  PLAYER_SOURCES,
  getSourceUrl,
  sourceSupportsProgress,
  sourceSkipsResetGuard,
  sourceProgressViaFrames,
  sourceNoSandbox,
  sourceIsAsync,
  sourceSupportsAnime,
  sourceIsAnimeCapable,
  getAnimeSourceUrl,
  fetchAnilistData,
  cleanAnilistDescription,
  isAnimeContent,
  ANIME_DEFAULT_SOURCE,
  NON_ANIME_DEFAULT_SOURCE,
  CLEAN_USER_AGENT,
  sourceUsesCleanUa,
  sourceIsTitleResolved,
  sourceResolver,
  sourceNoDownload,
  getGroupedSources,
  sourceIsDisabled,
  sourceAltHosts,
  urlWithHost,
} from "../utils/api";
import {
  PlayIcon,
  BookmarkIcon,
  BookmarkFillIcon,
  BackIcon,
  FilmIcon,
  DownloadIcon,
  WatchedIcon,
  EyeIcon,
  TrailerIcon,
  RatingLockIcon,
  SourceIcon,
  ShieldBlockIcon,
  PopOutIcon,
  SubtitlesIcon,
} from "../components/Icons";
import PlayerSubtitleOverlay from "../components/PlayerSubtitleOverlay";
import PlayerSubtitleMenu from "../components/PlayerSubtitleMenu";
import useAppSubtitles from "../utils/useAppSubtitles";
import DownloadModal from "../components/DownloadModal";
import TrailerModal from "../components/TrailerModal";
import BlockedStatsModal from "../components/BlockedStatsModal";
import { useBlockedStats } from "../utils/useBlockedStats";
import MediaCard from "../components/MediaCard";
import {
  PrimaryRating,
  RatingChips,
  primaryRatingSource,
} from "../components/RatingsPanel";
import "../styles/detail.css";
import { useMediaRatings } from "../utils/mdblist";
import { storage, STORAGE_KEYS } from "../utils/storage";
import {
  isSourceUnavailable,
  recordSourceFailure,
  recordSourceSuccess,
} from "../utils/sourceHealth";
import {
  fetchMovieRating,
  isRestricted,
  getAgeLimitSetting,
  getRatingCountry,
} from "../utils/ageRating";
import CastSection from "../components/CastSection";
import Rail from "../components/Rail";
import SimilarSection from "../components/SimilarSection";
import ImdbFacts from "../components/ImdbFacts";
import BrandRow from "../components/BrandRow";
import DetailBackdrop from "../components/DetailBackdrop";
import { useCredits } from "../utils/useCredits";
import {
  GAMEPAD_PLAYER_SCRIPT,
  GAMEPAD_EXIT_CHECK_JS,
  GAMEPAD_EXIT_RESET_JS,
  GAMEPAD_CLEANUP_JS,
} from "../utils/playerGamepadScript";
import { useSourceId } from "../utils/useSourceId";
import usePlayerSeek from "../utils/usePlayerSeek";
import { SKIP_CONTROLS_JS, REMOVE_SKIP_CONTROLS_JS } from "../utils/skipControls";
import {
  getPreferredServer,
  setPreferredServer,
  getPreferredSelection,
  setPreferredSelection,
  clearPreferredSelection,
} from "../utils/sourceServerStore";
import { usePlayerEvents } from "../utils/playerEvents";
import { setPlayerGamepadActive } from "../utils/gamepadPlayerState";
import HiAnimeLoader from "../components/HiAnimeLoader";
import ArabicSourceLoader from "../components/ArabicSourceLoader";
import ArabicSourcePicker from "../components/ArabicSourcePicker";
import EmbedwaveSourcePicker from "../components/EmbedwaveSourcePicker";
import EmbedwaveLoader from "../components/EmbedwaveLoader";
import PlayerServerStatus from "../components/PlayerServerStatus";
import { sourceSummary } from "../utils/embedwaveFormat.mjs";
import { playerPageOptions } from "../utils/playerPageOptions.mjs";
import {
  createAutoRequestId,
  guestLoadCounts,
  isLocalPlaybackUrl,
  parseQualitySignal,
  samePlaybackLocation,
} from "../utils/embedwaveSelection.mjs";
import { resolveSourceFlow, resolveWebviewStream } from "../utils/arabicSourceFlow";
import { useTranslation } from "react-i18next";
import i18n from "../i18n";
import { isFutureDate } from "../utils/dates.mjs";

// A title counts as watched once this share of its runtime has played.
const WATCHED_PERCENT = 95;

export default function MoviePage({
  item,
  apiKey,
  playerSettings,
  onSave,
  isSaved,
  onHistory,
  progress,
  saveProgress,
  onBack,
  onSettings,
  onDownloadStarted,
  onNotify,
  watched,
  onMarkWatched,
  onMarkUnwatched,
  downloads,
  onGoToDownloads,
  onSelect,
  onOpenCategory,
}) {
  const { t } = useTranslation();
  const [details, setDetails] = useState(null);
  const [playing, setPlaying] = useState(false);
  const [showDownload, setShowDownload] = useState(false);
  const [trailerKey, setTrailerKey] = useState(null);
  const [showTrailer, setShowTrailer] = useState(false);
  const credits = useCredits("movie", item.id, apiKey);

  const [m3u8Url, setM3u8Url] = useState(null);
  // The headers the resolved stream needs; a download without them is refused.
  const streamHeadersRef = useRef({ url: null, headers: {} });
  // The servers one FaselHD page offers, and the one being tried.
  const webviewServersRef = useRef([]);
  const webviewServerRef = useRef(0);
  const webviewRetriedRef = useRef(false);
  const [interceptedSubs, setInterceptedSubs] = useState([]);
  const [playerSource, setPlayerSource] = useState(
    () => storage.get("playerSource") || NON_ANIME_DEFAULT_SOURCE,
  );

  // Accent colour + subtitle lang come from App-level state (via props),
  // so they are always fresh after Settings save without any extra storage reads.
  const playerAccentColor = playerSettings?.accentColor ?? null;
  const playerSubLang = playerSettings?.subtitleLang ?? null;
  const progressViaFrames = useMemo(
    () => sourceProgressViaFrames(playerSource),
    [playerSource],
  );
  // Providers with a documented postMessage API (BingeAPI, VidLink, VixSrc)
  // The provider reports which of its servers is playing; remembering it per
  // title makes the next episode open on the same server.
  const mediaKeyForServer = `movie_${item.id}`;
  const handleServerChange = useCallback(
    (name) => setPreferredServer(playerSource, mediaKeyForServer, name),
    [playerSource, mediaKeyForServer],
  );
  const readPlayerEvents = usePlayerEvents(playerSource, playing, {
    onServerChange: handleServerChange,
  });
  const preferredServer = getPreferredServer(playerSource, mediaKeyForServer);

  // A source can disappear between releases (e.g. a dead provider domain):
  // fall back to the default instead of rendering an empty player.
  useEffect(() => {
    const src = PLAYER_SOURCES.find((s) => s.id === playerSource);
    // Unknown or switched-off sources fall back to the default one
    if (src && !src.disabled) return;
    setPlayerSource(NON_ANIME_DEFAULT_SOURCE);
    storage.set("playerSource", NON_ANIME_DEFAULT_SOURCE);
  }, [playerSource]);
  const [showSourceMenu, setShowSourceMenu] = useState(false);
  const [showSubMenu, setShowSubMenu] = useState(false);
  const [subMenuPos, setSubMenuPos] = useState(null);
  const subBtnRef = useRef(null);
  const [dubMode, setDubMode] = useState(
    () => storage.get(STORAGE_KEYS.HIANIME_DUB_MODE) || "sub",
  );
  const [anilistData, setAnilistData] = useState(null);
  const [menuPos, setMenuPos] = useState(null);
  const sourceRef = useRef(null);
  const playerWrapRef = useRef(null);
  const webviewRef = useRef(null);
  // Always-current refs for interval callbacks, avoids stale closures without restarting the interval
  const saveProgressRef = useRef(saveProgress);
  saveProgressRef.current = saveProgress;
  const onMarkWatchedRef = useRef(onMarkWatched);
  onMarkWatchedRef.current = onMarkWatched;
  // HiAnime async URL resolution
  const [resolvedPlayerUrl, setResolvedPlayerUrl] = useState(null);
  const [resolvingUrl, setResolvingUrl] = useState(false);
  const [resolveError, setResolveError] = useState(null);
  // A provider mirror used because the primary host failed its health check
  const [hostOverride, setHostOverride] = useState(null);
  // The provider's host failed its health check: nothing is loaded
  const [unhealthyHost, setUnhealthyHost] = useState(false);
  // Title-resolved sources: disambiguation candidates + the title actually matched
  const [sourcePicker, setSourcePicker] = useState(null);
  const [matchedSource, setMatchedSource] = useState(null);
  const [pickNonce, setPickNonce] = useState(0);
  const pickedCandidateRef = useRef(null);
  const pendingWebviewHookRef = useRef(false);
  const expiredRetriesRef = useRef(0);
  // Native EmbedWave: the provider catalog as it fills in, and its picker
  const [embedwaveProviders, setEmbedwaveProviders] = useState([]);
  const [embedwavePickerOpen, setEmbedwavePickerOpen] = useState(false);
  const [embedwaveLoading, setEmbedwaveLoading] = useState(false);
  // The verified server and file that are playing right now. A pick only
  // becomes `embedwaveCurrent` after the main process verified it; until then
  // it is `embedwavePending` and the picker must not mark it as playing.
  const [embedwaveCurrent, setEmbedwaveCurrent] = useState(null);
  const [embedwavePending, setEmbedwavePending] = useState(null);
  // Refs mirror the above so the resolve-effect can guard without stale closures
  const resolvingUrlRef = useRef(false);
  const resolvedPlayerUrlRef = useRef(null);
  // Bumped whenever the item/source/episode changes or a new resolve starts.
  // Async IPC answers captured under an older epoch are ignored.
  const resolveEpochRef = useRef(0);
  const playingRef = useRef(false);
  playingRef.current = playing;
  // Scopes auto-sweep progress to one request and quality signals to the
  // qualities array returned for the stream that is playing.
  const embedwaveRequestIdRef = useRef(null);
  const embedwaveQualitiesRef = useRef(null);

  // Clears everything a resolved stream left behind (used on failover / re-pick)
  const resetPlayerState = useCallback(() => {
    setM3u8Url(null);
    setInterceptedSubs([]);
    resolvedPlayerUrlRef.current = null;
    setResolvedPlayerUrl(null);
    resolvingUrlRef.current = false;
    setResolvingUrl(false);
    setResolveError(null);
    setSourcePicker(null);
    setMatchedSource(null);
    pendingWebviewHookRef.current = false;
  }, []);
  const [collection, setCollection] = useState(null); // { name, parts }
  // Webview loading overlay
  const [webviewLoading, setWebviewLoading] = useState(false);

  // ID the selected source expects (TMDB id, or converted IMDb id)
  const srcId = useSourceId(playerSource, "movie", item.id, apiKey);
  // Re-show the loading overlay once a resolved IMDb id swaps in the real URL
  useEffect(() => {
    if (srcId.id && playing) setWebviewLoading(true);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [srcId.id]);
  const [playerFullscreen, setPlayerFullscreen] = useState(false);
  // pipOpen=true: main webview shows about:blank, pop-out window has the real player
  const [pipOpen, setPipOpen] = useState(false);
  const pipUrlRef = useRef(null); // URL to restore when pop-out closes
  const pipWebContentsIdRef = useRef(null); // cached WebContents ID of the pop-out window
  // The app's own subtitle layer: search, load, sync, and the switch that
  // turns the provider's captions off.
  const appSubs = useAppSubtitles({
    playing,
    webviewRef,
    pipWebContentsIdRef,
    pipOpen,
    tmdbId: item.id,
    mediaType: "movie",
    // Subtitles made for the release that is on screen sort first.
    playingRelease: embedwaveCurrent?.release || "",
  });

  // Derived: detect anime before any effects so effects can use it
  const isAnime = useMemo(() => isAnimeContent(item, details), [item.id, details]);

  // Providers that expose several audio tracks open on the title's original
  // language, so a Korean film does not start on an English dub.
  const originalAudioLang = (details || item).original_language || null;

  // Direct (non-async) player URL. Anime-capable sources (Vidnest) use their
  // anime route (AniList id + episode 1 + sub/dub) when AniList data exists;
  // otherwise the regular TMDB movie route is used.
  const playerDirectUrl = useMemo(() => {
    let url = null;
    if (isAnime && sourceSupportsAnime(playerSource) && anilistData?.id) {
      url = getAnimeSourceUrl(
        playerSource,
        anilistData.id,
        1,
        dubMode,
        {},
        anilistData?.idMal ?? null,
      );
    }
    if (!url) {
      url = getSourceUrl(
        playerSource,
        "movie",
        srcId.id,
        null,
        null,
        {},
        playerAccentColor,
        playerSubLang,
        preferredServer,
        originalAudioLang,
      );
    }
    if (!url) return null;
    // A provider mirror that answered the health check when the primary did not
    return hostOverride ? urlWithHost(url, hostOverride) : url;
  }, [
    isAnime,
    playerSource,
    anilistData,
    dubMode,
    srcId.id,
    playerAccentColor,
    playerSubLang,
    preferredServer,
    originalAudioLang,
    hostOverride,
  ]);

  // Blocked request stats
  const {
    sessionTotal: blockedSession,
    alltimeTotal: blockedAlltime,
    showModal: showBlockedModal,
    setShowModal: setShowBlockedModal,
    getSessionDomains: getBlockedDomains,
  } = useBlockedStats(item.id);

  // Age rating
  const [rating, setRating] = useState({ cert: null, minAge: null });
  const ageLimitSetting = useMemo(() => getAgeLimitSetting(storage), []);
  const ratingCountry = useMemo(() => getRatingCountry(storage), []);
  const restricted = isRestricted(rating.minAge, ageLimitSetting);

  const progressKey = `movie_${item.id}`;
  const pct = progress[progressKey] || 0;
  const isWatched = !!watched?.[progressKey];
  const hasProgress = pct > 0;

  // ── Derived display values (must be declared before any callbacks that use them) ──
  const d = details || item;
  const {
    ratings: mdblistRatings,
    score: mdblistScore,
    loading: mdblistRatingsLoading,
  } = useMediaRatings("movie", item?.id);
  const title = d.title || d.name;
  const year = (d.release_date || "").slice(0, 4);
  // What the download modal needs to resolve the stream on its own, so a
  // download does not require playing the film first.
  const downloadResolveArgs = useMemo(
    () => ({
      sourceId: playerSource,
      type: "movie",
      title,
      originalTitle: d.original_title || null,
      year: year || null,
      season: 1,
      episode: 1,
      tmdbId: item.id,
      apiKey,
    }),
    [playerSource, title, d.original_title, year, item.id, apiKey],
  );
  const mediaName = `${title}${year ? " (" + year + ")" : ""}`;

  const { watchedSecs, totalSecs, displayPct, progressLabel } = useMemo(() => {
    const watchedSecs = storage.get("dlTime_" + progressKey) || 0;
    const totalSecs = d?.runtime ? d.runtime * 60 : 0;
    const derivedPct =
      watchedSecs > 0 && totalSecs > 0
        ? Math.floor((watchedSecs / totalSecs) * 100)
        : 0;
    const displayPct = pct > 0 ? pct : derivedPct;
    const fmt = (s) => {
      const h = Math.floor(s / 3600);
      const m = Math.floor((s % 3600) / 60);
      const sec = Math.floor(s % 60);
      return h > 0
        ? `${h}:${String(m).padStart(2, "0")}:${String(sec).padStart(2, "0")}`
        : `${m}:${String(sec).padStart(2, "0")}`;
    };
    const progressLabel =
      watchedSecs > 0 && totalSecs > 0
        ? `${fmt(watchedSecs)} / ${fmt(totalSecs)}`
        : watchedSecs > 0
          ? fmt(watchedSecs)
          : displayPct > 0
            ? `${displayPct}%`
            : null;
    return { watchedSecs, totalSecs, displayPct, progressLabel };
  }, [progressKey, pct, d?.runtime]);

  // Read threshold from settings (default 20s), stable across renders
  const [watchedThreshold] = useState(() => storage.get("watchedThreshold") ?? 20);

  // Resume where the user stopped, and skip ±90 s, on every embed provider.
  // The app's own overlay (resume toast, ±90 s) follows the pointer: it appears
  // on mouse movement and hides again after a short idle, so it never sits on
  // top of the provider's controls.
  const [controlsVisible, setControlsVisible] = useState(false);
  const controlsTimerRef = useRef(null);
  const showControls = useCallback(() => {
    setControlsVisible(true);
    if (controlsTimerRef.current) clearTimeout(controlsTimerRef.current);
    controlsTimerRef.current = setTimeout(() => setControlsVisible(false), 2600);
  }, []);
  useEffect(
    () => () => {
      if (controlsTimerRef.current) clearTimeout(controlsTimerRef.current);
    },
    [],
  );

  // Skip controls and the keyboard shortcuts every player answers to, in every
  // source: the guest handles them itself while it has the focus.
  useEffect(() => {
    const wv = webviewRef.current;
    if (!wv || !playing) return undefined;

    const inject = () => {
      wv.executeJavaScript(SKIP_CONTROLS_JS).catch(() => {});
    };

    wv.addEventListener("dom-ready", inject);
    try {
      inject();
    } catch {}

    return () => {
      wv.removeEventListener("dom-ready", inject);
      try {
        wv.executeJavaScript(REMOVE_SKIP_CONTROLS_JS);
      } catch {}
    };
  }, [playing, playerSource]);

  const { seek: seekPlayer, toast: playerToast } = usePlayerSeek({
    playing,
    progressKey,
    isAsync: sourceIsAsync(playerSource),
    playerSource,
    webviewRef,
    pipWebContentsIdRef,
  });

  useEffect(() => {
    if (playerToast) showControls();
  }, [playerToast, showControls]);

  // Ref to prevent double-marking
  const autoMarkedRef = useRef(false);
  // Tracks last known playback position, used to detect resolution-change resets
  const lastKnownTimeRef = useRef(0);
  // Timestamp until which we ignore reset detection (post-seekback cooldown)
  const seekBackCooldownRef = useRef(0);

  useEffect(() => {
    let mounted = true;
    // Videos and images ride along with the details, so the trailer button and
    // the backdrop are ready with the first response instead of a second
    // round-trip.
    tmdbFetch(`/movie/${item.id}?append_to_response=videos,images`, apiKey)
      .then((d) => {
        if (mounted) setDetails(d);
      })
      .catch(() => {
        if (mounted) setDetails(item);
      });
    return () => {
      mounted = false;
    };
  }, [item.id, apiKey]);

  useEffect(() => {
    let mounted = true;
    fetchMovieRating(item.id, apiKey, ratingCountry).then((r) => {
      if (mounted) setRating(r);
    });
    return () => {
      mounted = false;
    };
  }, [item.id, apiKey, ratingCountry]);

  // The trailer key comes with the details; the separate call only covers the
  // case where the details request failed and the page fell back to `item`.
  useEffect(() => {
    if (!details || details.videos) return undefined;
    let mounted = true;
    tmdbFetch(`/movie/${item.id}/videos`, apiKey)
      .then((data) => {
        if (!mounted) return;
        const videos = data.results || [];
        const trailer =
          videos.find((v) => v.type === "Trailer" && v.site === "YouTube") ||
          videos.find((v) => v.site === "YouTube");
        if (trailer) setTrailerKey(trailer.key);
      })
      .catch(() => {});
    return () => {
      mounted = false;
    };
  }, [details, item.id, apiKey]);

  // Trailer key from the appended videos, preferring an official trailer.
  useEffect(() => {
    const videos = details?.videos?.results;
    if (!Array.isArray(videos)) return;
    const youtube = videos.filter((video) => video.site === "YouTube" && video.key);
    const trailer =
      youtube.find((video) => video.type === "Trailer" && video.official) ||
      youtube.find((video) => video.type === "Trailer") ||
      youtube[0];
    setTrailerKey(trailer ? trailer.key : null);
  }, [details]);

  // Fetch movie collection (sequels/prequels)
  useEffect(() => {
    setCollection(null);
    if (!details?.belongs_to_collection?.id) return;
    let mounted = true;
    tmdbFetch(`/collection/${details.belongs_to_collection.id}`, apiKey)
      .then((data) => {
        if (!mounted) return;
        const parts = (data.parts || [])
          .map((p) => ({ ...p, media_type: "movie" }))
          .sort((a, b) => (a.release_date || "").localeCompare(b.release_date || ""));
        if (parts.length > 1) {
          setCollection({ name: data.name, parts });
        }
      })
      .catch(() => {});
    return () => {
      mounted = false;
    };
  }, [details?.belongs_to_collection?.id, apiKey]);

  // Reset m3u8 URL, subtitle URL and source menu whenever the movie or source changes
  useEffect(() => {
    setM3u8Url(null);
    setInterceptedSubs([]);
    setShowSourceMenu(false);
    setShowSubMenu(false);
    setAnilistData(null);
    resolvedPlayerUrlRef.current = null;
    setResolvedPlayerUrl(null);
    resolvingUrlRef.current = false;
    setResolvingUrl(false);
    setResolveError(null);
    setSourcePicker(null);
    setMatchedSource(null);
    pickedCandidateRef.current = null;
    pendingWebviewHookRef.current = false;
    expiredRetriesRef.current = 0;
    resolveEpochRef.current += 1;
    embedwaveRequestIdRef.current = null;
    embedwaveQualitiesRef.current = null;
    setEmbedwaveCurrent(null);
    setEmbedwavePending(null);
    setEmbedwavePickerOpen(false);
    setWebviewLoading(true); // instantly blank the player on every source/item switch
  }, [item.id, playerSource, dubMode]);

  // Fetch AniList data + auto-set source for anime/non-anime
  useEffect(() => {
    let mounted = true;
    if (isAnime) {
      fetchAnilistData(item.title || item.name, "ANIME", item.id).then((data) => {
        if (mounted && data) setAnilistData(data);
      });
      // Switch to anime source if current source is not an anime source
      // (anime-only tagged sources and anime-capable ones like Vidnest are fine).
      // Title-resolved sources stay: they serve anime with Arabic subs too.
      if (!sourceIsAnimeCapable(playerSource) && !sourceIsTitleResolved(playerSource)) {
        const saved = storage.get("playerSource");
        setPlayerSource(sourceIsAnimeCapable(saved) ? saved : ANIME_DEFAULT_SOURCE);
      }
    } else {
      // Switch back to non-anime source if current source is anime-only
      const currentSrc = PLAYER_SOURCES.find((s) => s.id === playerSource);
      if (currentSrc?.tag) {
        const saved = storage.get("playerSource");
        const savedSrc = PLAYER_SOURCES.find((s) => s.id === saved);
        setPlayerSource(!savedSrc?.tag ? saved : NON_ANIME_DEFAULT_SOURCE);
      }
    }
    return () => {
      mounted = false;
    };
  }, [item.id, isAnime]);

  // Resolve an async source: HiAnime, or a title-resolved provider (Arabic
  // tier, or the native EmbedWave resolver)
  useEffect(() => {
    if (!playing) return;
    const isTitleResolved = sourceIsTitleResolved(playerSource);
    const isEmbedwave = sourceResolver(playerSource) === "embedwave";

    if (!sourceIsAsync(playerSource)) return;
    // Use refs as guards
    if (resolvedPlayerUrlRef.current || resolvingUrlRef.current) return;
    const epoch = resolveEpochRef.current + 1;
    resolveEpochRef.current = epoch;
    const requestId = isEmbedwave ? createAutoRequestId() : null;
    if (requestId) embedwaveRequestIdRef.current = requestId;
    const isCurrent = () => resolveEpochRef.current === epoch && playingRef.current;
    resolvingUrlRef.current = true;
    setResolvingUrl(true);
    setResolveError(null);
    setSourcePicker(null);
    if (isEmbedwave) {
      embedwaveQualitiesRef.current = null;
      setEmbedwaveProviders([]);
      setEmbedwaveLoading(true);
      setEmbedwaveCurrent(null);
      setEmbedwavePending(null);
    }
    const startTime = storage.get("dlTime_" + progressKey) || 0;
    let mounted = true;

    const stillCurrent = () => mounted && resolveEpochRef.current === epoch;

    // A resolver error is a diagnosis, never a reason to open another server
    // behind the user's back: they see what went wrong and pick themselves.
    const fail = (message) => {
      if (!stillCurrent()) return;
      setResolveError(message || i18n.t("movie.notFoundOnSource"));
    };

    const run = async () => {
      try {
        if (isTitleResolved) {
          const res = await resolveSourceFlow(
            isEmbedwave
              ? {
                  sourceId: playerSource,
                  mode: "auto",
                  type: "movie",
                  tmdbId: item.id,
                  audioLang: originalAudioLang || "original",
                  pin: getPreferredSelection(playerSource, mediaKeyForServer),
                  requestId,
                }
              : {
                  sourceId: playerSource,
                  type: "movie",
                  title,
                  originalTitle: d.original_title || null,
                  year: year || null,
                  season: 1,
                  episode: 1,
                  candidate: pickedCandidateRef.current,
                  // The site's own name for this film is fetched from TMDB in
                  // the flow; the key never leaves the renderer.
                  tmdbId: item.id,
                  apiKey,
                },
            { startTime, isCurrent },
          );
          if (!stillCurrent()) return;
          if (res.providers) {
            setEmbedwaveProviders(res.providers);
            setEmbedwaveLoading(false);
          }
          if (isEmbedwave) {
            embedwaveQualitiesRef.current = Array.isArray(res.qualities)
              ? res.qualities
              : null;
            setEmbedwaveCurrent(
              res.ok && res.provider
                ? {
                    providerId: res.provider,
                    providerName: res.providerName || res.provider,
                    sourceUrl: res.source?.url || null,
                    sourceLabel: sourceSummary(res.source) || res.source?.label || null,
                    release: res.source?.label || "",
                  }
                : null,
            );
          }
          if (res.needsPicker) {
            setSourcePicker(res.candidates);
            return;
          }
          if (!res.ok) {
            fail(res.error);
            return;
          }
          pickedCandidateRef.current = null;
          setMatchedSource(
            res.matched ? { ...res.matched, source: playerSource } : null,
          );
          if (res.kind === "webview") {
            // FaselHD: load its obfuscated player page, then read the JW config
            pendingWebviewHookRef.current = true;
            webviewServersRef.current = res.servers?.length ? res.servers : [res.url];
            webviewServerRef.current = 0;
            webviewRetriedRef.current = false;
            resolvedPlayerUrlRef.current = res.url;
            setResolvedPlayerUrl(res.url);
            return;
          }
          resolvedPlayerUrlRef.current = res.playerUrl;
          setResolvedPlayerUrl(res.playerUrl);
          if (res.streamUrl) {
            streamHeadersRef.current = {
              url: res.streamUrl,
              headers: res.headers || {},
              followRedirects: res.followRedirects !== false,
            };
            setM3u8Url(res.streamUrl);
          }
          return;
        }

        const res = await window.electron.resolveHiAnime({
          title,
          seasonNumber: 1,
          episodeNumber: 1,
          isMovie: true,
          translationType: dubMode,
        });
        if (!stillCurrent()) return;
        if (res?.ok && res.url) {
          if (res.isDirectMp4 !== undefined) {
            const player = await window.electron.setPlayerVideo({
              url: res.url,
              referer: res.referer || "https://hianime.fm/",
              subtitle: res.subtitle || null,
              subtitles: res.subtitles || null,
              startTime,
              ...playerPageOptions(),
            });
            if (!stillCurrent()) return;
            if (!player?.playerUrl) {
              fail(player?.error || "Failed to start local player");
              return;
            }
            resolvedPlayerUrlRef.current = player.playerUrl;
            setResolvedPlayerUrl(player.playerUrl);
            streamHeadersRef.current = {
              url: res.url,
              headers: res.referer ? { Referer: res.referer } : {},
            };
            setM3u8Url(res.url);
          } else {
            resolvedPlayerUrlRef.current = res.url;
            setResolvedPlayerUrl(res.url);
          }
        } else {
          fail(res?.error || i18n.t("movie.notFoundOnHiAnime"));
        }
      } catch (e) {
        if (stillCurrent()) {
          setResolveError(e?.message || i18n.t("movie.genericError"));
        }
      } finally {
        if (stillCurrent()) {
          resolvingUrlRef.current = false;
          setResolvingUrl(false);
        }
      }
    };

    run();
    return () => {
      mounted = false;
      if (requestId && embedwaveRequestIdRef.current === requestId) {
        embedwaveRequestIdRef.current = null;
      }
    };
  }, [playing, playerSource, dubMode, pickNonce]);

  // The native EmbedWave resolver paints its provider list as answers arrive
  useEffect(() => {
    if (!playing || sourceResolver(playerSource) !== "embedwave") return;
    const off = window.electron?.onEmbedwaveProgress?.((entry) => {
      if (!entry) return;
      if (entry.requestId !== embedwaveRequestIdRef.current) return;
      if (entry.type === "providers") {
        setEmbedwaveProviders(entry.providers || []);
        return;
      }
      const provider = entry.provider;
      if (!provider?.id) return;
      setEmbedwaveProviders((prev) =>
        prev.some((item) => item.id === provider.id)
          ? prev.map((item) => (item.id === provider.id ? provider : item))
          : [...prev, provider],
      );
    });
    return () => {
      if (typeof off === "function") off();
    };
  }, [playing, playerSource, item.id]);

  // Stream tokens expire (24 h / ~6 h / IP-bound): when the origin starts
  // rejecting the media request, resolve again instead of leaving a dead player.
  useEffect(() => {
    if (!playing || !sourceIsTitleResolved(playerSource)) return;
    // Native EmbedWave owns a local player that already offers a retry, and the
    // viewer can pick another server. Silently re-sweeping here would switch
    // streams behind their back, so only the Arabic flow refreshes itself.
    if (sourceResolver(playerSource) === "embedwave") return;
    const off = window.electron?.onArabicStreamExpired?.(() => {
      if (expiredRetriesRef.current >= 2) return;
      expiredRetriesRef.current += 1;
      resolvedPlayerUrlRef.current = null;
      setResolvedPlayerUrl(null);
      resolvingUrlRef.current = false;
      setResolvingUrl(false);
      setResolveError(null);
      setPickNonce((n) => n + 1);
    });
    return () => {
      if (typeof off === "function") off();
    };
  }, [playing, playerSource]);

  // FaselHD: read the JW Player config out of the loaded player page and hand
  // the stream to the app's own player. If the config cannot be read the
  // provider's own player simply stays on screen.
  useEffect(() => {
    if (!playing || !pendingWebviewHookRef.current) return;
    const wv = webviewRef.current;
    if (!wv) return;
    let cancelled = false;
    const timer = setTimeout(async () => {
      const res = await resolveWebviewStream(wv, {
        startTime: storage.get("dlTime_" + progressKey) || 0,
      });
      if (cancelled) return;
      pendingWebviewHookRef.current = false;
      if (res.ok) {
        resolvedPlayerUrlRef.current = res.playerUrl;
        setResolvedPlayerUrl(res.playerUrl);
        if (res.streamUrl) {
          streamHeadersRef.current = {
            url: res.streamUrl,
            headers: res.headers || {},
            followRedirects: res.followRedirects !== false,
          };
          setM3u8Url(res.streamUrl);
        }
        return;
      }
      // An expired token usually means the page came from the site's cache:
      // one fresh resolve replaces it. Only then does the next server take over.
      if (res.error === "token-expired" && !webviewRetriedRef.current) {
        webviewRetriedRef.current = true;
        resolvedPlayerUrlRef.current = null;
        setResolvedPlayerUrl(null);
        resolvingUrlRef.current = false;
        setResolvingUrl(false);
        setResolveError(null);
        setPickNonce((n) => n + 1);
        return;
      }
      // This server cannot play (its token expired, or it has no readable
      // config): the page's next server takes over.
      const next = webviewServersRef.current[webviewServerRef.current + 1];
      if (next) {
        webviewServerRef.current += 1;
        pendingWebviewHookRef.current = true;
        resolvedPlayerUrlRef.current = next;
        setResolvedPlayerUrl(next);
        return;
      }
      setResolveError(
        res.error === "token-expired"
          ? t("tv.errors.tokenExpired")
          : t("tv.errors.webviewNoStream"),
      );
    }, 1500);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [playing, resolvedPlayerUrl, playerSource]);

  // The user picked one of the ambiguous titles: resolve again from that item
  const handlePickCandidate = useCallback((candidate) => {
    pickedCandidateRef.current = candidate;
    setSourcePicker(null);
    resolvedPlayerUrlRef.current = null;
    setResolvedPlayerUrl(null);
    resolvingUrlRef.current = false;
    setResolvingUrl(false);
    setResolveError(null);
    setPickNonce((n) => n + 1);
  }, []);

  // ── Native EmbedWave: server picker ────────────────────────────────────────
  const embedwaveArgs = useCallback(
    (extra = {}) => ({
      sourceId: playerSource,
      type: "movie",
      tmdbId: item.id,
      audioLang: originalAudioLang || "original",
      ...extra,
    }),
    [playerSource, item.id, originalAudioLang],
  );

  const handleOpenEmbedwavePicker = useCallback(async () => {
    setShowSourceMenu(false);
    setEmbedwavePickerOpen(true);
    if (embedwaveProviders.length) return;
    const epoch = resolveEpochRef.current;
    setEmbedwaveLoading(true);
    try {
      const res = await window.electron?.resolveEmbedwaveSource?.(
        embedwaveArgs({ mode: "providers" }),
      );
      if (res?.ok && resolveEpochRef.current === epoch) {
        setEmbedwaveProviders(res.providers || []);
      }
    } catch {
      // the picker shows the empty state
    } finally {
      if (resolveEpochRef.current === epoch) setEmbedwaveLoading(false);
    }
  }, [embedwaveArgs, embedwaveProviders.length]);

  const handleLoadEmbedwaveSources = useCallback(
    async (provider) => {
      const res = await window.electron?.resolveEmbedwaveSource?.(
        embedwaveArgs({
          mode: "sources",
          provider: provider.id,
          providerName: provider.name,
        }),
      );
      return res || { ok: false, error: i18n.t("sources.embedwave.loadFailed") };
    },
    [embedwaveArgs],
  );

  const handlePickEmbedwaveSource = useCallback(
    async ({ provider, source, remember }) => {
      setEmbedwavePickerOpen(false);
      resetPlayerState();
      const epoch = resolveEpochRef.current + 1;
      resolveEpochRef.current = epoch;
      embedwaveRequestIdRef.current = null;
      embedwaveQualitiesRef.current = null;
      const isCurrent = () => resolveEpochRef.current === epoch && playingRef.current;
      // The guest drops to about:blank while the main process verifies the
      // stream; without this the player area would be a black rectangle. The
      // pick is pending, not current: it must not be marked as playing until
      // the main process returns a verified stream.
      setWebviewLoading(true);
      setEmbedwaveCurrent(null);
      setEmbedwavePending({
        providerId: provider.id,
        providerName: provider.name,
        sourceUrl: source.url,
        sourceLabel: sourceSummary(source) || source.label || null,
      });
      resolvingUrlRef.current = true;
      setResolvingUrl(true);
      const startTime = storage.get("dlTime_" + progressKey) || 0;
      try {
        const res = await resolveSourceFlow(
          embedwaveArgs({
            mode: "pick",
            provider: provider.id,
            providerName: provider.name,
            url: source.url,
          }),
          { startTime, isCurrent },
        );
        if (resolveEpochRef.current !== epoch || !playingRef.current) return;
        if (!res.ok) {
          embedwaveQualitiesRef.current = null;
          setEmbedwavePending(null);
          setEmbedwaveCurrent(null);
          setResolveError(res.error || i18n.t("movie.notFoundOnSource"));
          return;
        }
        if (remember) {
          setPreferredSelection(playerSource, mediaKeyForServer, {
            provider: provider.id,
            resolution: source.resolution ?? null,
            audio: source.audio?.[0] ?? null,
          });
        }
        setMatchedSource(res.matched ? { ...res.matched, source: playerSource } : null);
        embedwaveQualitiesRef.current = Array.isArray(res.qualities)
          ? res.qualities
          : null;
        setEmbedwaveCurrent({
          providerId: res.provider || provider.id,
          providerName: res.providerName || provider.name,
          sourceUrl: res.source?.url || source.url,
          sourceLabel:
            sourceSummary(res.source || source) ||
            res.source?.label ||
            source.label ||
            null,
          release: res.source?.label || source.label || "",
        });
        setEmbedwavePending(null);
        resolvedPlayerUrlRef.current = res.playerUrl;
        setResolvedPlayerUrl(res.playerUrl);
      } catch (e) {
        if (resolveEpochRef.current !== epoch || !playingRef.current) return;
        embedwaveQualitiesRef.current = null;
        setEmbedwavePending(null);
        setEmbedwaveCurrent(null);
        setResolveError(e?.message || i18n.t("movie.genericError"));
      } finally {
        if (resolveEpochRef.current === epoch) {
          resolvingUrlRef.current = false;
          setResolvingUrl(false);
        }
      }
    },
    [embedwaveArgs, mediaKeyForServer, playerSource, progressKey, resetPlayerState],
  );

  const handleForgetEmbedwavePin = useCallback(() => {
    clearPreferredSelection(playerSource, mediaKeyForServer);
    setEmbedwavePickerOpen(false);
  }, [playerSource, mediaKeyForServer]);

  useEffect(() => {
    if (!window.electron) return;
    const handler = window.electron.onM3u8Found((url) => {
      setM3u8Url((prev) => (prev !== url ? url : prev));
    });
    return () => window.electron.offM3u8Found(handler);
  }, []);

  // Close the source dropdown on page scroll or a click outside. Scrolling the
  // dropdown itself must not close it: the list has 21 sources and the capture
  // listener used to swallow every attempt to scroll or drag its scrollbar.
  useEffect(() => {
    if (!showSourceMenu) return;
    const onScroll = (event) => {
      const target = event.target;
      if (
        target instanceof Element &&
        (target.closest(".source-dropdown") || target === document.body)
      ) {
        return;
      }
      setShowSourceMenu(false);
    };
    const handleClick = (e) => {
      if (
        sourceRef.current?.contains(e.target) ||
        e.target.closest?.(".source-dropdown")
      )
        return;
      setShowSourceMenu(false);
    };
    window.addEventListener("scroll", onScroll, { capture: true, passive: true });
    document.addEventListener("mousedown", handleClick);
    return () => {
      window.removeEventListener("scroll", onScroll, { capture: true });
      document.removeEventListener("mousedown", handleClick);
    };
  }, [showSourceMenu]);

  useEffect(() => {
    if (!window.electron) return;
    const handler = window.electron.onSubtitleFound(({ url, lang }) => {
      // Only keep VTT, deduplicate per language (latest wins)
      if (!url || !url.toLowerCase().includes(".vtt")) return;
      setInterceptedSubs((prev) => {
        const filtered = prev.filter((s) => s.lang !== lang);
        return [...filtered, { url, lang: lang || "unknown" }];
      });
    });
    return () => window.electron.offSubtitleFound(handler);
  }, []);

  // Reset auto-mark guard when a new movie loads or watched state resets
  useEffect(() => {
    autoMarkedRef.current = false;
    lastKnownTimeRef.current = 0;
    seekBackCooldownRef.current = 0;
  }, [item.id, isWatched]);

  // Show loader instantly when play starts
  useEffect(() => {
    if (playing) setWebviewLoading(true);
  }, [playing]);

  // ── Webview memory cleanup ────────────────────────────────────────────────
  // useLayoutEffect fires synchronously BEFORE React mutates the DOM, so the
  // webview is still attached when we navigate it to about:blank.
  // This lets Chromium unload.
  useLayoutEffect(() => {
    if (playing) return;
    const wv = webviewRef.current;
    if (wv) {
      try {
        wv.src = "about:blank";
      } catch {}
    }
  }, [playing]);

  // On unmount: signal main process to destroy the player WebContents and flush session cache.
  useEffect(() => {
    return () => {
      resolveEpochRef.current += 1;
      embedwaveRequestIdRef.current = null;
      embedwaveQualitiesRef.current = null;
      window.electron?.playerStopped?.();
    };
  }, []);

  // ── Controller support: play/pause, seek, volume, fullscreen ─────────────
  // Only active while the "controller support" setting is on.
  const [gamepadEnabled, setGamepadEnabled] = useState(
    () => storage.get(STORAGE_KEYS.GAMEPAD_ENABLED) !== false, // default on
  );
  useEffect(() => {
    const handler = () =>
      setGamepadEnabled(storage.get(STORAGE_KEYS.GAMEPAD_ENABLED) !== false);
    window.addEventListener("streambert:gamepad-settings-changed", handler);
    return () =>
      window.removeEventListener("streambert:gamepad-settings-changed", handler);
  }, []);

  useEffect(() => {
    setPlayerGamepadActive(gamepadEnabled && playing);
    return () => setPlayerGamepadActive(false);
  }, [playing, gamepadEnabled]);

  useEffect(() => {
    const wv = webviewRef.current;
    if (!wv || !playing || !gamepadEnabled) return;

    const inject = () => {
      wv.executeJavaScript(GAMEPAD_PLAYER_SCRIPT).catch(() => {});
    };
    wv.addEventListener("dom-ready", inject);
    try {
      inject();
    } catch {}

    // Poll for a B-button "leave the player" request from the guest script.
    const exitPoll = setInterval(async () => {
      try {
        const requested = await wv.executeJavaScript(GAMEPAD_EXIT_CHECK_JS);
        if (requested) {
          wv.executeJavaScript(GAMEPAD_EXIT_RESET_JS).catch(() => {});
          setPlaying(false);
        }
      } catch {}
    }, 250);

    return () => {
      wv.removeEventListener("dom-ready", inject);
      clearInterval(exitPoll);
      try {
        wv.executeJavaScript(GAMEPAD_CLEANUP_JS);
      } catch {}
    };
    // playerSource: the webview is remounted when the UA mode changes
  }, [playing, gamepadEnabled, playerSource]);

  // Attach webview load events so we know when the new source has painted
  useEffect(() => {
    if (!playing) return;
    const wv = webviewRef.current;
    if (!wv) return;
    let disposed = false;
    const done = () => setWebviewLoading(false);

    // The local player announces the slot of the variant that reached
    // canplay. Only trust it on our own local player page, only for the page
    // this resolution started, and only for the qualities it returned.
    const onConsole = (...args) => {
      if (disposed) return;
      if (sourceResolver(playerSource) !== "embedwave") return;
      const first = args[0];
      const message = String(
        (first && typeof first === "object" && first.message) || args[2] || "",
      );
      const slot = parseQualitySignal(message);
      if (slot == null) return;
      let guestUrl = "";
      try {
        guestUrl = wv.getURL();
      } catch {}
      if (!samePlaybackLocation(guestUrl, resolvedPlayerUrlRef.current)) return;
      const qualities = embedwaveQualitiesRef.current;
      const next = Array.isArray(qualities) ? qualities[slot] : null;
      if (!next?.url) return;
      setEmbedwaveCurrent((prev) => {
        if (!prev) return prev;
        const sourceLabel = next.label || prev.sourceLabel;
        if (prev.sourceUrl === next.url && prev.sourceLabel === sourceLabel) {
          return prev;
        }
        // The variant that is playing now is the release subtitles are matched to.
        return {
          ...prev,
          sourceUrl: next.url,
          sourceLabel,
          release: next.label || prev.release,
        };
      });
    };

    const onLoad = () => {
      // While an async source is still resolving the guest sits on about:blank.
      // That load says nothing about the stream and must not take the loading
      // screen down.
      let guestUrl = "";
      try {
        guestUrl = wv.getURL();
      } catch {}
      if (
        !guestLoadCounts({
          asyncSource: sourceIsAsync(playerSource),
          hasResolvedUrl: !!resolvedPlayerUrlRef.current,
          guestUrl,
        })
      ) {
        return;
      }
      recordSourceSuccess(playerSource);
      done();
    };
    const onFail = (event) => {
      // Sub-frame and cancelled navigations say nothing about the provider.
      if (event?.isMainFrame === false || event?.errorCode === -3) {
        done();
        return;
      }
      // The local player page is ours; if it genuinely fails to load, show the
      // error instead of leaving a black rectangle, and do not blame the
      // provider for it.
      if (
        sourceResolver(playerSource) === "embedwave" &&
        isLocalPlaybackUrl(resolvedPlayerUrlRef.current)
      ) {
        setResolveError(event?.errorDescription || `ERR ${event?.errorCode ?? "?"}`);
        done();
        return;
      }
      recordSourceFailure(
        playerSource,
        event?.errorDescription || `ERR ${event?.errorCode ?? "?"}`,
      );
      done();
    };
    wv.addEventListener("did-finish-load", onLoad);
    wv.addEventListener("did-fail-load", onFail);
    wv.addEventListener("console-message", onConsole);
    return () => {
      disposed = true;
      wv.removeEventListener("did-finish-load", onLoad);
      wv.removeEventListener("did-fail-load", onFail);
      wv.removeEventListener("console-message", onConsole);
    };
  }, [playing, playerSource, item.id]);

  // Health-check the provider's host before loading it. These domains rotate;
  // a dead host must show up as unavailable instead of silently swapping the
  // user to another server. Only host-level failures count (DNS / TLS / 5xx).
  useEffect(() => {
    setUnhealthyHost(false);
  }, [playerSource, playerDirectUrl]);

  useEffect(() => {
    if (!playing || sourceIsAsync(playerSource) || !playerDirectUrl) return;
    if (sourceIsDisabled(playerSource)) return;
    let cancelled = false;
    const run = async () => {
      const api = window.electron;
      if (!api?.checkSourceHealth) return;
      setResolveError(null);
      let res = null;
      try {
        res = await api.checkSourceHealth(playerDirectUrl);
      } catch {
        res = null;
      }
      if (cancelled || !res) return;
      if (res.ok) return;
      const mirrors = sourceAltHosts(playerSource);
      if (mirrors.length && !hostOverride) {
        setHostOverride(mirrors[0]);
        return;
      }
      recordSourceFailure(playerSource, res.reason);
      setUnhealthyHost(true);
      setWebviewLoading(false);
      setResolveError(res.reason || i18n.t("sources.unavailable"));
    };
    run();
    return () => {
      cancelled = true;
    };
  }, [playing, playerDirectUrl, playerSource, hostOverride]);

  // ── Auto-track progress + auto-watched every 5s ──────────────────────────
  useEffect(() => {
    if (!playing || !sourceSupportsProgress(playerSource)) return;
    let interval = null;
    const timer = setTimeout(() => {
      interval = setInterval(async () => {
        try {
          const wv = webviewRef.current;
          if (!wv) return;
          let result;
          const eventResult = readPlayerEvents();
          // When the pop-out window is open the main webview shows about:blank
          // -> query the pip window's webContents directly.
          if (
            pipWebContentsIdRef.current != null &&
            window.electron?.queryVideoProgress
          ) {
            result = await window.electron.queryVideoProgress(
              pipWebContentsIdRef.current,
            );
          } else if (eventResult) {
            // Documented provider postMessage events (fresh data only)
            result = eventResult;
          } else if (progressViaFrames && window.electron?.queryVideoProgress) {
            result = await window.electron.queryVideoProgress(wv.getWebContentsId());
          } else {
            result = await wv.executeJavaScript(`
              (() => {
                const v = document.querySelector('video')
                if (!v || !v.duration || v.duration === Infinity || v.paused) return null
                // Re-attach seek tracker if video element was recreated (e.g. quality change)
                if (!v._seekTracked) {
                  v._seekTracked = true
                  v.addEventListener('seeked', () => {
                    v._lastUserSeek = Date.now()
                    v._lastUserSeekTo = v.currentTime
                  })
                }
                return {
                  currentTime: v.currentTime,
                  duration: v.duration,
                  recentUserSeek: v._lastUserSeek ? (Date.now() - v._lastUserSeek < 6000) : false,
                  lastUserSeekTo: v._lastUserSeekTo ?? null,
                }
              })()
            `);
          }
          if (result && result.duration > 0) {
            const ct = result.currentTime;

            // ── Resolution-change reset detection ──────────────────────────
            // Videasy resets to 0 on quality change. We only seek back if:
            // - ct is near zero (≤5s)
            // - we were well into the video (>30s)
            // - the user did NOT manually seek in the last 6s
            const now = Date.now();
            if (
              !sourceSkipsResetGuard(playerSource) &&
              lastKnownTimeRef.current > 30 &&
              ct <= 5 &&
              !result.recentUserSeek
            ) {
              if (now > seekBackCooldownRef.current) {
                // First reset: seek back and start cooldown
                const seekTo = lastKnownTimeRef.current;
                seekBackCooldownRef.current = now + 8000;
                try {
                  await wv.executeJavaScript(`
                    (() => {
                      const v = document.querySelector('video')
                      if (v) v.currentTime = ${seekTo}
                    })()
                  `);
                } catch {}
              }
              // In both cases (first reset or cooldown): skip progress save with wrong position
              return;
            }

            // If user seeked, update ref to their chosen position immediately
            if (result.recentUserSeek && result.lastUserSeekTo !== null) {
              lastKnownTimeRef.current = result.lastUserSeekTo;
            } else {
              lastKnownTimeRef.current = ct;
            }
            const p = Math.floor((ct / result.duration) * 100);
            saveProgressRef.current(progressKey, Math.min(p, 100));
            // Also persist actual seconds so DownloadsPage can show resume position
            storage.set("dlTime_" + progressKey, Math.floor(ct));

            // Auto-mark watched: a percentage of the runtime, so a short title is
            // not marked while a third of it is still playing. The seconds
            // threshold stays as a fallback for very long videos.
            const remaining = result.duration - ct;
            const watchedPct = (ct / result.duration) * 100;
            if (
              !autoMarkedRef.current &&
              (watchedPct >= WATCHED_PERCENT ||
                (remaining <= watchedThreshold && remaining >= 0))
            ) {
              autoMarkedRef.current = true;
              onMarkWatchedRef.current?.(
                progressKey,
                { ...d, media_type: "movie" },
                {
                  source: "auto",
                },
              );
            }
          }
        } catch {}
      }, 5000);
    }, 3000);
    return () => {
      clearTimeout(timer);
      clearInterval(interval);
    };
  }, [
    playing,
    progressKey,
    watchedThreshold,
    playerSource,
    progressViaFrames,
    readPlayerEvents,
  ]);

  const handlePlay = useCallback(() => {
    setM3u8Url(null);
    setInterceptedSubs([]);
    setPlaying(true);
    onHistory({ ...d, media_type: "movie" });
  }, [d, onHistory]);

  // "Watch Now" in the hero opens this page with `autoplay`; the effect that
  // acts on it lives below, next to the restrictions it has to respect.

  // ── Fullscreen ────────────────────────────────────────────────────────────
  // The app owns fullscreen: the player wrapper is the fullscreen element, so
  // everything the app draws over the provider's video stays visible (the Next
  // Up prompt, the skip buttons, the subtitle layer and its panel). A provider's
  // own fullscreen button reaches the app through the fullscreen bridge; a guest
  // that still goes native (a frame the bridge did not reach) falls back to the
  // CSS overlay.
  useEffect(() => {
    if (!playing) return undefined;
    const mark = (on) => {
      setPlayerFullscreen(on);
      if (on) document.documentElement.setAttribute("data-player-fullscreen", "1");
      else document.documentElement.removeAttribute("data-player-fullscreen");
    };
    const syncGuest = (on) => {
      const id = webviewRef.current?.getWebContentsId?.() ?? null;
      if (id != null)
        window.electron?.syncGuestFullscreen?.({ webContentsId: id, active: on });
    };
    // The browser can refuse to fullscreen the host element (it may have no
    // user gesture of its own); the window itself then goes fullscreen, so the
    // button never leaves the player enlarged inside a windowed app.
    const enter = () => {
      const wrap = playerWrapRef.current;
      if (wrap && typeof wrap.requestFullscreen === "function") {
        try {
          const result = wrap.requestFullscreen();
          if (result && typeof result.then === "function") {
            result
              .then(() => mark(true))
              .catch(() => {
                window.electron?.setWindowFullscreen?.(true);
                mark(true);
              });
            return;
          }
          mark(true);
          return;
        } catch {
          // fall through to the window
        }
      }
      window.electron?.setWindowFullscreen?.(true);
      mark(true);
    };
    const leave = () => {
      if (document.fullscreenElement) {
        document.exitFullscreen?.();
        return;
      }
      window.electron?.setWindowFullscreen?.(false);
      mark(false);
    };
    // Esc pressed in the app's own UI while the window is fullscreen.
    const onKey = (event) => {
      if (event.key !== "Escape" || event.repeat) return;
      if (
        !document.fullscreenElement &&
        !document.documentElement.hasAttribute("data-player-fullscreen")
      )
        return;
      leave();
    };
    document.addEventListener("keydown", onKey, true);
    const enterH = window.electron?.onWebviewEnterFullscreen?.(() => mark(true));
    const leaveH = window.electron?.onWebviewLeaveFullscreen?.(() => leave());
    const requestH = window.electron?.onWebviewFullscreenRequest?.(({ want }) => {
      const wrap = playerWrapRef.current;
      if (!wrap) return;
      if (!want) {
        leave();
        return;
      }
      if (document.fullscreenElement === wrap) return;
      enter();
    });
    // The window left fullscreen without the guest asking (Esc, the window
    // manager): follow it and tell the guest.
    const windowH = window.electron?.onWindowFullscreenChanged?.(({ active }) => {
      if (!active && document.fullscreenElement) {
        document.exitFullscreen?.();
        return;
      }
      mark(active);
      syncGuest(active);
    });
    return () => {
      document.removeEventListener("keydown", onKey, true);
      if (enterH) window.electron?.offWebviewEnterFullscreen?.(enterH);
      if (leaveH) window.electron?.offWebviewLeaveFullscreen?.(leaveH);
      if (requestH) window.electron?.offWebviewFullscreenRequest?.(requestH);
      if (windowH) window.electron?.offWindowFullscreenChanged?.(windowH);
      document.documentElement.removeAttribute("data-player-fullscreen");
    };
  }, [playing]);

  // Keep the app in step with the browser: Esc leaves fullscreen without the
  // guest asking for it, and the guest's frames have to be told.
  useEffect(() => {
    const onChange = () => {
      const active = !!document.fullscreenElement;
      setPlayerFullscreen(active);
      if (active) document.documentElement.setAttribute("data-player-fullscreen", "1");
      else document.documentElement.removeAttribute("data-player-fullscreen");
      const id = webviewRef.current?.getWebContentsId?.() ?? null;
      if (id != null)
        window.electron?.syncGuestFullscreen?.({ webContentsId: id, active });
    };
    document.addEventListener("fullscreenchange", onChange);
    return () => document.removeEventListener("fullscreenchange", onChange);
  }, []);

  // ── PiP pop-out: navigate main webview away so only one stream is active ──
  useEffect(() => {
    if (!playing) return;
    const openH = window.electron?.onPipOpened?.(async () => {
      setPipOpen(true);
      pipWebContentsIdRef.current =
        (await window.electron.getPipWebContentsId?.()) ?? null;
    });
    const closeH = window.electron?.onPipClosed?.(() => {
      pipUrlRef.current = null;
      pipWebContentsIdRef.current = null;
      setPipOpen(false);
    });
    return () => {
      if (openH) window.electron?.offPipOpened?.(openH);
      if (closeH) window.electron?.offPipClosed?.(closeH);
    };
  }, [playing]);

  // Prefer AniList metadata for anime when available
  const displayOverview =
    isAnime && anilistData?.description
      ? cleanAnilistDescription(anilistData.description)
      : d.overview;
  const displayScore =
    isAnime && anilistData?.averageScore
      ? (anilistData.averageScore / 10).toFixed(1)
      : d.vote_average > 0
        ? d.vote_average.toFixed(1)
        : null;
  const displayGenres =
    isAnime && anilistData?.genres?.length
      ? anilistData.genres.map((g, i) => ({ id: i, name: g }))
      : d.genres || [];

  // Unreleased detection
  const isUnreleased = useMemo(() => isFutureDate(d.release_date), [d.release_date]);

  // "Watch Now" in the hero opens this page with `autoplay`, so playback starts
  // without a second click.
  const autoplayRequested = useRef(!!item.autoplay);
  useEffect(() => {
    if (!autoplayRequested.current || restricted || isUnreleased) return;
    autoplayRequested.current = false;
    handlePlay();
  }, [restricted, isUnreleased, handlePlay]);

  // Check if this movie is already downloaded or currently downloading
  const movieDownload = (downloads || []).find(
    (dl) =>
      dl.mediaType === "movie" &&
      (dl.tmdbId === item.id || dl.mediaId === item.id) &&
      (dl.status === "completed" ||
        dl.status === "local" ||
        dl.status === "downloading"),
  );

  // The compact sticky bar appears once the hero has scrolled away.
  const heroRef = useRef(null);
  const [heroGone, setHeroGone] = useState(false);
  useEffect(() => {
    const hero = heroRef.current;
    if (!hero || typeof IntersectionObserver === "undefined") return undefined;
    const observer = new IntersectionObserver(
      ([entry]) => setHeroGone(!entry.isIntersecting),
      { threshold: 0 },
    );
    observer.observe(hero);
    return () => observer.disconnect();
  }, []);

  return (
    <div className="fade-in detail-page">
      <div
        className={`detail-sticky${heroGone ? " detail-sticky--on" : ""}`}
        aria-hidden={!heroGone}
      >
        <button
          className="detail-sticky__back"
          onClick={onBack}
          tabIndex={heroGone ? 0 : -1}
        >
          <BackIcon /> {t("detail.stickyBack", { defaultValue: "Back" })}
        </button>
        <div className="detail-sticky__title" title={title}>
          {title}
        </div>
      </div>
      <div className="detail-hero" ref={heroRef}>
        <DetailBackdrop path={d.backdrop_path} backdrops={d.images?.backdrops} />
        <div className="detail-gradient" />
        <div className="detail-text-scrim" />
        <button className="detail-back" onClick={onBack}>
          <BackIcon /> {t("movie.back")}
        </button>
        <div className="detail-content">
          <div className="detail-poster" style={{ position: "relative" }}>
            {d.poster_path ? (
              <img src={imgUrl(d.poster_path)} alt={title} loading="lazy" />
            ) : (
              <div
                style={{
                  width: "100%",
                  height: "100%",
                  display: "flex",
                  alignItems: "center",
                  justifyContent: "center",
                  color: "var(--text3)",
                }}
              >
                <FilmIcon />
              </div>
            )}
            {isWatched && (
              <div className="detail-watched-badge">
                <WatchedIcon size={36} />
              </div>
            )}
          </div>
          <div className="detail-info">
            <h1 className="detail-title">{title}</h1>
            <div className="detail-facts">
              {year && <span>{year}</span>}
              {d.runtime && (
                <span>{t("movie.runtimeMin", { runtime: d.runtime })}</span>
              )}
              {d.original_language && <span>{d.original_language?.toUpperCase()}</span>}
            </div>
            <div className="detail-badges">
              {rating.cert && (
                <span
                  className={`detail-badge detail-cert${restricted ? " detail-cert--restricted" : ""}`}
                  title={restricted ? t("movie.inappropriateAge") : undefined}
                >
                  {restricted && <RatingLockIcon size={11} />}
                  {rating.cert}
                </span>
              )}
            </div>
            <div className="detail-ratings">
              <PrimaryRating ratings={mdblistRatings} fallback={displayScore} />
              {mdblistRatingsLoading && !mdblistRatings ? (
                <span className="detail-ratings__loading">{t("ratings.loading")}</span>
              ) : (
                <RatingChips
                  ratings={mdblistRatings}
                  score={mdblistScore}
                  exclude={
                    primaryRatingSource(mdblistRatings) ||
                    (displayScore ? "tmdb" : null)
                  }
                />
              )}
            </div>
            {!isWatched && displayPct > 0 && (
              <div className="progress-bar-row" style={{ marginBottom: 12 }}>
                <div className="progress-bar-outer">
                  <div
                    className="progress-bar-fill"
                    style={{ width: `${Math.min(displayPct, 100)}%` }}
                  />
                </div>
                <span style={{ fontSize: 12, color: "var(--text3)" }}>
                  {progressLabel}
                </span>
              </div>
            )}
            <div className="detail-actions">
              {isUnreleased ? (
                <button
                  className="btn btn-primary btn-restricted"
                  disabled
                  title={t("movie.notReleasedYet")}
                >
                  {t("movie.unreleased")}
                </button>
              ) : restricted ? (
                <button
                  className="btn btn-primary btn-restricted"
                  disabled
                  title={t("movie.restrictedTitle")}
                >
                  {t("movie.restricted")}
                </button>
              ) : (
                <button className="btn btn-primary" onClick={handlePlay}>
                  <PlayIcon /> {playing ? t("movie.restart") : t("movie.play")}
                </button>
              )}
              {trailerKey &&
                (restricted ? (
                  <button
                    className="btn btn-secondary btn-restricted"
                    disabled
                    title={t("movie.restrictedTitle")}
                  >
                    {t("movie.trailerRestricted")}
                  </button>
                ) : (
                  <button
                    className="btn btn-secondary"
                    onClick={() => setShowTrailer(true)}
                  >
                    <TrailerIcon /> {t("movie.trailer")}
                  </button>
                ))}
              {!isUnreleased && !restricted && (
                <button
                  className="btn btn-secondary"
                  onClick={() => setShowDownload(true)}
                  title={t("movie.downloadTitle")}
                >
                  <DownloadIcon /> {t("movie.download")}
                </button>
              )}
              <button
                className={`btn detail-toggle${isSaved ? " detail-toggle--on" : ""}`}
                onClick={onSave}
                aria-pressed={isSaved}
              >
                {isSaved ? <BookmarkFillIcon /> : <BookmarkIcon />}
                {isSaved ? t("movie.saved") : t("movie.save")}
              </button>
              {!isUnreleased &&
                (isWatched ? (
                  <button
                    className="btn detail-toggle detail-toggle--watched detail-toggle--on"
                    onClick={() => onMarkUnwatched?.(progressKey)}
                    aria-pressed
                  >
                    <WatchedIcon size={16} />{" "}
                    {t("movie.watchedVerb", { defaultValue: "Watched" })}
                  </button>
                ) : (
                  <>
                    <button
                      className="btn detail-toggle detail-toggle--watched"
                      onClick={() =>
                        onMarkWatched?.(progressKey, { ...d, media_type: "movie" })
                      }
                      aria-pressed={false}
                    >
                      <EyeIcon />{" "}
                      {t("movie.markWatchedVerb", { defaultValue: "Mark watched" })}
                    </button>
                    {hasProgress && (
                      <button
                        className="btn btn-ghost"
                        style={{ fontSize: 13 }}
                        onClick={() => {
                          saveProgress(progressKey, 0);
                          storage.set("dlTime_" + progressKey, null);
                        }}
                      >
                        {t("movie.notStarted")}
                      </button>
                    )}
                  </>
                ))}
            </div>
            <p className="detail-overview">{displayOverview}</p>
            <div className="genres">
              {displayGenres.map((g) => (
                <button
                  key={g.id}
                  type="button"
                  className="genre-tag genre-tag--button"
                  title={g.name}
                  onClick={() =>
                    onOpenCategory?.({
                      kind: "discover",
                      id: `genre-${g.id}`,
                      mediaType: "movie",
                      title: g.name,
                      filters: { withGenres: String(g.id) },
                    })
                  }
                >
                  {g.name}
                </button>
              ))}
            </div>
            <BrandRow
              item={{ ...item, media_type: "movie" }}
              onOpenCategory={onOpenCategory}
            />
            <ImdbFacts
              certificate={rating.cert}
              type="movie"
              id={item.id}
              apiKey={apiKey}
              ratings={mdblistRatings}
            />
          </div>
        </div>
      </div>

      {playing && !restricted && !isUnreleased && (
        <div className="section">
          <div
            className={`player-wrap${playerFullscreen ? " player-wrap--fullscreen" : ""}`}
            ref={playerWrapRef}
            onMouseMove={showControls}
          >
            {playerToast && controlsVisible && (
              <div className="player-toast">{playerToast}</div>
            )}
            <div
              className={`player-skip${controlsVisible ? " player-skip--visible" : ""}`}
            >
              <button
                type="button"
                onClick={() => seekPlayer(-90, { relative: true })}
                aria-label={t("player.skipBack")}
                title={t("player.skipBack")}
              >
                −90s
              </button>
              <button
                type="button"
                onClick={() => seekPlayer(90, { relative: true })}
                aria-label={t("player.skipForward")}
                title={t("player.skipForward")}
              >
                +90s
              </button>
            </div>
            {/* Universal source-loading overlay, shown instantly on every source/item switch */}
            {webviewLoading && !resolveError && (
              <div
                style={{
                  position: "absolute",
                  inset: 0,
                  zIndex: 10,
                  display: "flex",
                  flexDirection: "column",
                  alignItems: "center",
                  justifyContent: "center",
                  background: "rgba(0,0,0,0.92)",
                  gap: 14,
                  borderRadius: "inherit",
                }}
              >
                {sourceResolver(playerSource) === "embedwave" ? (
                  <EmbedwaveLoader
                    providers={embedwaveProviders}
                    current={embedwaveCurrent}
                    pending={embedwavePending}
                    playerStarting={!resolvingUrl && !!resolvedPlayerUrl}
                    title={title}
                    backdrop={d.backdrop_path ? imgUrl(d.backdrop_path, "w780") : null}
                  />
                ) : sourceResolver(playerSource) === "arabic" ? (
                  <ArabicSourceLoader
                    playerStarting={!resolvingUrl && !!resolvedPlayerUrl}
                  />
                ) : sourceIsAsync(playerSource) ? (
                  <HiAnimeLoader
                    what="movie"
                    playerStarting={!resolvingUrl && !!resolvedPlayerUrl}
                  />
                ) : (
                  <>
                    <div className="spinner" />
                    <span style={{ fontSize: 14, color: "var(--text2)" }}>
                      {t("movie.loadingSource", {
                        source:
                          PLAYER_SOURCES.find((s) => s.id === playerSource)?.label ??
                          t("movie.sourceLower"),
                      })}
                    </span>
                  </>
                )}
              </div>
            )}
            {/* error if lookup failed */}
            {resolveError && !resolvingUrl && (
              <div
                style={{
                  position: "absolute",
                  inset: 0,
                  zIndex: 10,
                  display: "flex",
                  flexDirection: "column",
                  alignItems: "center",
                  justifyContent: "center",
                  background: "rgba(0,0,0,0.85)",
                  gap: 10,
                  borderRadius: "inherit",
                }}
              >
                <span style={{ fontSize: 28 }}>⚠️</span>
                <span style={{ fontSize: 14, color: "var(--text2)" }}>
                  {unhealthyHost
                    ? t("sources.unavailable")
                    : sourceIsTitleResolved(playerSource)
                      ? t("movie.notFoundOnSource")
                      : t("movie.notFoundOnHiAnime")}
                </span>
                <span style={{ fontSize: 12, color: "var(--text3)" }}>
                  {resolveError}
                </span>
                <span style={{ fontSize: 12, color: "var(--text3)" }}>
                  {t("movie.tryDifferentSourceOrDub")}
                </span>
              </div>
            )}
            {/* ID conversion failed (sources that need an IMDb / Kinopoisk ID) */}
            {srcId.error && (
              <div
                style={{
                  position: "absolute",
                  inset: 0,
                  zIndex: 11,
                  display: "flex",
                  flexDirection: "column",
                  alignItems: "center",
                  justifyContent: "center",
                  background: "rgba(0,0,0,0.85)",
                  gap: 10,
                  borderRadius: "inherit",
                }}
              >
                <span style={{ fontSize: 28 }}>⚠️</span>
                <span style={{ fontSize: 14, color: "var(--text2)" }}>
                  {t("movie.couldNotResolveId", { idLabel: srcId.idLabel })}
                </span>
                <span style={{ fontSize: 12, color: "var(--text3)" }}>
                  {t("movie.idErrorTryDifferent", { error: srcId.error })}
                </span>
              </div>
            )}
            {/* Pop-out active: main stream is paused, pop-out has the real player */}
            {pipOpen && (
              <div
                style={{
                  position: "absolute",
                  inset: 0,
                  zIndex: 20,
                  display: "flex",
                  flexDirection: "column",
                  alignItems: "center",
                  justifyContent: "center",
                  background: "rgba(0,0,0,0.92)",
                  gap: 16,
                  borderRadius: "inherit",
                }}
              >
                <PopOutIcon size={36} />
                <span
                  style={{
                    fontSize: 15,
                    color: "var(--text1)",
                    fontWeight: 600,
                  }}
                >
                  {t("movie.playingInPopout")}
                </span>
                <span
                  style={{
                    fontSize: 12,
                    color: "var(--text2)",
                    textAlign: "center",
                    maxWidth: 260,
                  }}
                >
                  {t("movie.popoutReloadHint")}
                </span>
                <button
                  className="player-overlay-btn"
                  onClick={() => window.electron?.closePipWindow?.()}
                  style={{ marginTop: 4 }}
                >
                  {t("movie.closePopoutReturn")}
                </button>
              </div>
            )}
            <webview
              ref={webviewRef}
              // A fresh guest per UA mode: loadURL's userAgent override sticks
              // to the WebContents, so it can't be unset on a reused webview.
              key={sourceUsesCleanUa(playerSource) ? "ua-clean" : "ua-default"}
              useragent={sourceUsesCleanUa(playerSource) ? CLEAN_USER_AGENT : undefined}
              src={
                pipOpen
                  ? "about:blank"
                  : sourceIsAsync(playerSource)
                    ? resolvedPlayerUrl || "about:blank"
                    : unhealthyHost
                      ? "about:blank"
                      : playerDirectUrl || "about:blank"
              }
              partition="persist:player"
              allowpopups="false"
              allowfullscreen="true"
              sandbox={
                sourceNoSandbox(playerSource)
                  ? undefined
                  : "allow-scripts allow-same-origin allow-forms"
              }
              style={{
                position: "absolute",
                inset: 0,
                width: "100%",
                height: "100%",
                border: "none",
                visibility:
                  webviewLoading || (sourceIsAsync(playerSource) && !resolvedPlayerUrl)
                    ? "hidden"
                    : "visible",
              }}
            />
            <PlayerSubtitleOverlay
              cues={appSubs.cues}
              language={appSubs.active?.language}
              raised={controlsVisible}
            />
            {showSubMenu && subMenuPos && (
              <PlayerSubtitleMenu
                position={subMenuPos}
                onClose={() => setShowSubMenu(false)}
                subs={appSubs}
                pipOpen={pipOpen}
                onOpenSettings={onSettings}
                toggleRef={subBtnRef}
              />
            )}
            {/* Left-side overlay button group, flex row, no fixed px offsets */}
            <div className="player-overlay-group">
              <button
                ref={sourceRef}
                className="player-overlay-btn"
                onClick={() => {
                  const rect = sourceRef.current?.getBoundingClientRect();
                  if (rect) setMenuPos({ top: rect.bottom + 6, left: rect.left });
                  setShowSubMenu(false);
                  setShowSourceMenu((v) => !v);
                }}
                title={t("movie.changeSource")}
              >
                <SourceIcon />
                {PLAYER_SOURCES.find((s) => s.id === playerSource)?.label ??
                  t("movie.source")}
              </button>
              <button
                ref={subBtnRef}
                className="player-overlay-btn player-overlay-btn--subs"
                onClick={() => {
                  const rect = subBtnRef.current?.getBoundingClientRect();
                  if (rect)
                    setSubMenuPos({
                      top: rect.bottom + 6,
                      left: Math.max(12, Math.min(rect.left, window.innerWidth - 372)),
                    });
                  setShowSourceMenu(false);
                  setShowSubMenu((v) => !v);
                }}
                title={t("playerSubtitles.button")}
              >
                <SubtitlesIcon />
                {appSubs.active && <span className="player-overlay-dot" />}
              </button>
              {/* Sub/Dub toggle: HiAnime, and anime-capable sources (Vidnest) on anime titles */}
              {((sourceIsAsync(playerSource) && !sourceIsTitleResolved(playerSource)) ||
                (isAnime && sourceSupportsAnime(playerSource))) && (
                <button
                  className="player-overlay-btn"
                  onClick={() => {
                    const next = dubMode === "sub" ? "dub" : "sub";
                    setDubMode(next);
                    storage.set(STORAGE_KEYS.HIANIME_DUB_MODE, next);
                    setM3u8Url(null);
                    setInterceptedSubs([]);
                    resolvedPlayerUrlRef.current = null;
                    setResolvedPlayerUrl(null);
                    resolvingUrlRef.current = false;
                    setResolvingUrl(false);
                    setResolveError(null);
                  }}
                  title={t("movie.toggleSubDub")}
                >
                  {dubMode === "sub" ? t("movie.sub") : t("movie.dub")}
                </button>
              )}
              {sourceResolver(playerSource) === "embedwave" && (
                <button
                  className="player-overlay-btn"
                  onClick={handleOpenEmbedwavePicker}
                  title={t("sources.embedwave.servers")}
                >
                  {t("sources.embedwave.servers")}
                </button>
              )}
              {matchedSource?.title && (
                <span className="player-overlay-matched" title={matchedSource.title}>
                  {matchedSource.title}
                </span>
              )}
              {/* Blocked ads & trackers button */}
              <button
                className="player-overlay-btn"
                onClick={() => {
                  setShowSourceMenu(false);
                  setShowBlockedModal(true);
                }}
                title={t("movie.blockedAdsTrackers")}
              >
                <ShieldBlockIcon />
                {blockedSession > 0 && (
                  <span className="player-blocked-badge">{blockedSession}</span>
                )}
              </button>
              {/* Pop-out button*/}
              <button
                className="player-overlay-btn"
                onClick={() => {
                  if (pipOpen) {
                    window.electron?.closePipWindow?.();
                    return;
                  }
                  const url = sourceIsAsync(playerSource)
                    ? resolvedPlayerUrl
                    : playerDirectUrl;
                  if (!url) return;
                  pipUrlRef.current = url;
                  window.electron?.openPipWindow?.(
                    url,
                    item.title,
                    sourceUsesCleanUa(playerSource) ? CLEAN_USER_AGENT : null,
                  );
                }}
                title={pipOpen ? t("movie.closePopout") : t("movie.popOutPlayer")}
                disabled={
                  !pipOpen &&
                  (webviewLoading ||
                    !!(sourceIsAsync(playerSource) && !resolvedPlayerUrl))
                }
                style={pipOpen ? { color: "var(--red)" } : undefined}
              >
                <PopOutIcon />
              </button>
            </div>
            {showSourceMenu && menuPos && (
              <div
                className="source-dropdown source-dropdown--fixed"
                style={{ top: menuPos.top, left: menuPos.left }}
                onClick={(e) => e.stopPropagation()}
              >
                {getGroupedSources({ type: "movie" }).map((group) => (
                  <div key={group.id} className="source-dropdown__group">
                    <div className="source-dropdown__group-label">
                      {t(`sources.groups.${group.id}`, group.label)}
                    </div>
                    {group.sources.map((src) => {
                      // A source that keeps failing (or one that cannot be
                      // resolved at all today) stays visible but cannot be
                      // picked: no silent swap to another server.
                      const unavailable = src.disabled || isSourceUnavailable(src.id);
                      return (
                        <button
                          key={src.id}
                          className={
                            "source-dropdown__item" +
                            (playerSource === src.id
                              ? " source-dropdown__item--active"
                              : "") +
                            (unavailable ? " source-dropdown__item--disabled" : "")
                          }
                          disabled={unavailable}
                          title={unavailable ? t("sources.unavailable") : undefined}
                          onClick={() => {
                            setShowSourceMenu(false);
                            if (src.id === playerSource || unavailable) return;
                            setPlayerSource(src.id);
                            storage.set(STORAGE_KEYS.PLAYER_SOURCE, src.id);
                            setHostOverride(null);
                            setUnhealthyHost(false);
                            resetPlayerState();
                          }}
                        >
                          <span>{src.label}</span>
                          {src.tag && (
                            <span className="source-dropdown__tag">{src.tag}</span>
                          )}
                          {src.note && (
                            <span className="source-dropdown__note">{src.note}</span>
                          )}
                        </button>
                      );
                    })}
                  </div>
                ))}
              </div>
            )}
            <button
              className="player-overlay-btn"
              hidden={sourceNoDownload(playerSource)}
              onClick={() => {
                if (sourceNoDownload(playerSource)) return;
                if (movieDownload) {
                  onGoToDownloads?.(movieDownload.id);
                  return;
                }
                setShowSourceMenu(false);
                setShowDownload(true);
                // Nothing resolved yet: ask for the stream now, so the modal
                // has something to download instead of waiting.
                if (!m3u8Url && !resolvingUrlRef.current) {
                  setPickNonce((n) => n + 1);
                }
              }}
              title={
                movieDownload
                  ? movieDownload.status === "downloading"
                    ? t("movie.downloadingViewInDownloads")
                    : t("movie.alreadyDownloadedViewInDownloads")
                  : t("movie.download")
              }
            >
              {movieDownload ? (
                <span
                  className="player-downloaded-icon"
                  style={{
                    color:
                      movieDownload.status === "downloading" ? "var(--red)" : "#4caf50",
                  }}
                >
                  {movieDownload.status === "downloading" ? "↓" : "✓"}
                </span>
              ) : (
                <DownloadIcon />
              )}
              {!movieDownload && m3u8Url && <span className="player-overlay-dot" />}
              {!sourceSupportsProgress(playerSource) && (
                <span
                  className="player-no-progress-hint"
                  title={t("movie.noProgressTrackingTitle")}
                >
                  {t("movie.noTracking")}
                </span>
              )}
            </button>
          </div>

          {sourceResolver(playerSource) === "embedwave" && (
            <PlayerServerStatus
              current={embedwaveCurrent}
              onOpen={handleOpenEmbedwavePicker}
            />
          )}

          {displayPct > 0 && (
            <div className="progress-bar-row">
              <div className="progress-bar-outer">
                <div
                  className="progress-bar-fill"
                  style={{ width: `${Math.min(displayPct, 100)}%` }}
                />
              </div>
              <span style={{ fontSize: 12, color: "var(--text3)" }}>
                {progressLabel}
              </span>
            </div>
          )}
          <div className="progress-mark-row">
            <span style={{ fontSize: 12, color: "var(--text3)", marginRight: 4 }}>
              {t("movie.markProgress")}
            </span>
            {[25, 50, 75, 100].map((p) => (
              <button
                key={p}
                className="btn btn-ghost"
                style={{ padding: "5px 14px", fontSize: 12 }}
                onClick={() => saveProgress(progressKey, p)}
              >
                {p}%
              </button>
            ))}
          </div>
        </div>
      )}

      {collection && onSelect && (
        <div className="section detail-row">
          <div className="section-title">{collection.name}</div>
          <Rail label={collection.name} className="rail--collection">
            {collection.parts.map((part) => {
              const pk = `movie_${part.id}`;
              const isCurrent = part.id === item.id;
              return (
                <CollectionCard
                  key={part.id}
                  part={part}
                  pk={pk}
                  isCurrent={isCurrent}
                  onSelect={onSelect}
                  progress={progress[pk] || 0}
                  watched={watched}
                  onMarkWatched={onMarkWatched}
                  onMarkUnwatched={onMarkUnwatched}
                />
              );
            })}
          </Rail>
        </div>
      )}

      <CastSection cast={credits.cast} crew={credits.crew} />

      {onSelect && (
        <SimilarSection
          type="movie"
          id={item.id}
          apiKey={apiKey}
          onSelect={onSelect}
          watched={watched}
          onMarkWatched={onMarkWatched}
          onMarkUnwatched={onMarkUnwatched}
        />
      )}

      {showTrailer && trailerKey && (
        <TrailerModal
          trailerKey={trailerKey}
          title={title}
          onClose={() => setShowTrailer(false)}
        />
      )}

      {sourcePicker && (
        <ArabicSourcePicker
          candidates={sourcePicker}
          sourceLabel={PLAYER_SOURCES.find((s) => s.id === playerSource)?.label ?? ""}
          onPick={handlePickCandidate}
          onClose={() => setSourcePicker(null)}
        />
      )}

      {embedwavePickerOpen && (
        <EmbedwaveSourcePicker
          providers={embedwaveProviders}
          loading={embedwaveLoading}
          current={embedwaveCurrent}
          pin={getPreferredSelection(playerSource, mediaKeyForServer)}
          onLoadSources={handleLoadEmbedwaveSources}
          onPickSource={handlePickEmbedwaveSource}
          onForget={handleForgetEmbedwavePin}
          onClose={() => setEmbedwavePickerOpen(false)}
        />
      )}

      {showBlockedModal && (
        <BlockedStatsModal
          sessionDomains={getBlockedDomains()}
          sessionTotal={blockedSession}
          alltimeTotal={blockedAlltime}
          onClose={() => setShowBlockedModal(false)}
        />
      )}

      {showDownload && (
        <DownloadModal
          onClose={() => setShowDownload(false)}
          m3u8Url={m3u8Url}
          streamHeaders={
            streamHeadersRef.current.url === m3u8Url
              ? streamHeadersRef.current.headers
              : {}
          }
          followRedirects={
            streamHeadersRef.current.url === m3u8Url
              ? streamHeadersRef.current.followRedirects !== false
              : true
          }
          subtitles={interceptedSubs}
          mediaName={mediaName}
          onOpenSettings={onSettings}
          onDownloadStarted={onDownloadStarted}
          onNotify={onNotify}
          onViewDownloads={() => onGoToDownloads?.()}
          resolve={downloadResolveArgs}
          mediaId={item.id}
          mediaType="movie"
          posterPath={d.poster_path}
          tmdbId={item.id}
        />
      )}
    </div>
  );
}

// ── CollectionCard ─────────────────────────────────────────────────────────
// Isolated memo'd wrapper so the onClick for each collection part is stable
// and doesn't cause MediaCard to re-render on every progress tick.
const CollectionCard = memo(function CollectionCard({
  part,
  isCurrent,
  onSelect,
  progress,
  watched,
  onMarkWatched,
  onMarkUnwatched,
}) {
  const handleClick = useCallback(() => onSelect(part), [onSelect, part]);
  return (
    <div
      className="collection-card"
      style={{
        opacity: isCurrent ? 0.5 : 1,
        pointerEvents: isCurrent ? "none" : "auto",
      }}
    >
      <MediaCard
        item={part}
        onClick={handleClick}
        progress={progress}
        watched={watched}
        onMarkWatched={onMarkWatched}
        onMarkUnwatched={onMarkUnwatched}
      />
    </div>
  );
});
