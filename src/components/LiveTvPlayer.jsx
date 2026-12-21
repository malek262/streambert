import { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { CloseIcon, TVIcon, WarningIcon } from "./Icons";
import {
  createPlaybackSession,
  genreId,
  stepPlayback,
} from "../utils/iptvDirectory.mjs";
import usePlayerFullscreen from "../utils/usePlayerFullscreen";
import { playerPageOptions } from "../utils/playerPageOptions.mjs";
import PlayerGuest from "../components/PlayerGuest";
import {
  SKIP_CONTROLS_JS,
  REMOVE_SKIP_CONTROLS_JS,
  skipKeyAction,
  isInteractiveTarget,
} from "../utils/skipControls";

// Read only the visible official player's public DOM state (#player video),
// never a thumbnail, an ad video, a URL, credentials or the playlist. An HTML
// response alone proves nothing about a feed; #ptName names the station when
// the embed provides it.
const VIDEO_STATE = `(() => {
  const error = document.getElementById('playerError');
  const media = document.querySelector('#player video#video');
  const name = document.getElementById('ptName');
  return {
    player: !!media,
    failed: !!(media?.error || (error && !error.hidden && error.getClientRects().length)),
    time: media ? media.currentTime : null,
    ready: media ? media.readyState : 0,
    paused: media ? media.paused : true,
    seeking: media ? media.seeking : false,
    starting: !!(media && !media.paused),
    name: name && typeof name.textContent === "string" ? name.textContent.slice(0, 120) : null,
  };
})()`;

// The same reading for the app's own player page, which plays a stream from the
// viewer's own playlist. There is no name plate there, so identity stays
// unverified instead of being guessed.
const DIRECT_STATE = `(() => {
  const media = document.getElementById('v');
  const error = document.getElementById('error');
  return {
    player: !!media,
    failed: !!(media?.error || (error && !error.hidden && error.getClientRects().length)),
    time: media ? media.currentTime : null,
    ready: media ? media.readyState : 0,
    paused: media ? media.paused : true,
    seeking: media ? media.seeking : false,
    starting: !!(media && !media.paused),
    name: null,
  };
})()`;

function SignalIcon() {
  return (
    <svg viewBox="0 0 144 144" fill="none" aria-hidden="true">
      <circle cx="72" cy="72" r="68" stroke="currentColor" opacity=".17" />
      <circle cx="72" cy="72" r="53" stroke="currentColor" opacity=".26" />
      <circle cx="72" cy="72" r="38" stroke="currentColor" opacity=".4" />
      <path
        d="M48 91 72 72l24 19M72 73v24m-8 0h16M53 66a20 20 0 0 1 38 0m-28 2a10 10 0 0 1 18 0"
        stroke="currentColor"
        strokeWidth="2.5"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      <circle cx="72" cy="72" r="4" fill="currentColor" />
    </svg>
  );
}

/**
 * One attempt at playing a channel.
 * `channel.embed` is the broadcaster's published player (the public guide);
 * `channel.playlistId` is a channel from the viewer's own playlist, which is
 * played by the app's own player page. Both are verified the same way: a real
 * clock that advances twice without a seek, on the visible video element.
 */
function PlaybackAttempt({ channel, onResult, onRetry, onStop, wrapRef, fullscreen }) {
  const { t } = useTranslation();
  const guestRef = useRef(null);
  const navigatedRef = useRef(false);
  const [phase, setPhase] = useState("opening");
  const [playerUrl, setPlayerUrl] = useState(null);
  const direct = !channel.embed && !!channel.playlistId;
  const expected = direct ? "" : channel.displayName || channel.name;
  const source = direct ? playerUrl : channel.embed;

  useEffect(() => {
    if (!direct) return undefined;
    let cancelled = false;
    // Starting the app's own player page is bounded too: a hung request must
    // not leave the monitor on "opening" forever.
    const timer = setTimeout(() => {
      if (cancelled) return;
      setPhase("failed");
      onResult(channel.key, "failed");
    }, 15_000);
    window.electron
      ?.playIptvCustomChannel?.({
        playlistId: channel.playlistId,
        key: channel.key,
        ...playerPageOptions(),
      })
      .then((res) => {
        clearTimeout(timer);
        if (cancelled) return;
        if (!res?.ok || !res.playerUrl) {
          setPhase("failed");
          onResult(channel.key, "failed");
          return;
        }
        setPlayerUrl(res.playerUrl);
      })
      .catch(() => {
        clearTimeout(timer);
        if (cancelled) return;
        setPhase("failed");
        onResult(channel.key, "failed");
      });
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [channel.key, channel.playlistId, direct, onResult]);

  // The player page of an attempt that is over must not keep its stream alive.
  useEffect(() => {
    if (!direct || !playerUrl) return undefined;
    return () => {
      try {
        const token = new URL(playerUrl).searchParams.get("t");
        if (token) window.electron?.closeArabicPlayer?.(token);
      } catch {
        // a malformed URL only leaks one page
      }
    };
  }, [direct, playerUrl]);

  // The app's own player page lives on 127.0.0.1, which the webview guard
  // refuses as an attach-time `src`. So the guest is attached blank and pointed
  // at the page once it exists: changing the attribute instead would call
  // loadURL() on a guest that is not attached yet, which fails with ERR_FAILED.
  useEffect(() => {
    const guest = guestRef.current;
    if (!direct || !playerUrl || !guest) return undefined;
    let cancelled = false;
    const go = () => {
      if (cancelled || navigatedRef.current) return;
      navigatedRef.current = true;
      guest.loadURL(playerUrl).catch(() => {});
    };
    const attached = () => {
      try {
        return typeof guest.getWebContentsId === "function" && !!guest.getWebContentsId();
      } catch {
        return false;
      }
    };
    if (attached()) go();
    else guest.addEventListener("dom-ready", go, { once: true });
    return () => {
      cancelled = true;
      guest.removeEventListener("dom-ready", go);
    };
  }, [direct, playerUrl]);

  useEffect(() => {
    const guest = guestRef.current;
    if (!guest || !source) return undefined;
    let closed = false;
    let loadTimer;
    let pollTimer;
    let waitTimer;
    let begun = false;
    let session = createPlaybackSession(expected);

    const fail = () => {
      if (closed) return;
      closed = true;
      clearTimeout(loadTimer);
      clearTimeout(pollTimer);
      clearInterval(waitTimer);
      setPhase("failed");
      onResult(channel.key, "failed");
    };
    const sample = async () => {
      if (closed) return;
      let state;
      try {
        if (guest.getURL() !== source) return fail();
        state = await guest.executeJavaScript(direct ? DIRECT_STATE : VIDEO_STATE);
      } catch {
        // An unreadable guest counts as a missing player and stays bounded.
        state = null;
      }
      if (closed) return;
      const verdict = stepPlayback(session, state);
      session = verdict.session;
      if (verdict.outcome === "failed") return fail();
      if (verdict.outcome === "played") onResult(channel.key, "played");
      setPhase(verdict.phase);
      pollTimer = setTimeout(sample, 650);
    };
    // Sampling only starts on the document the attempt is about: a custom
    // channel's guest is first attached blank, and a provider may load its
    // player in more than one document.
    const onSource = () => {
      if (closed || begun) return;
      let url = null;
      try {
        url = guest.getURL();
      } catch {
        return; // not attached yet
      }
      if (url !== source) return;
      begun = true;
      clearTimeout(loadTimer);
      clearInterval(waitTimer);
      setPhase("opening");
      pollTimer = setTimeout(sample, 0);
    };
    const onFail = (event) => {
      if (event.isMainFrame && event.errorCode !== -3) fail();
    };
    guest.addEventListener("dom-ready", onSource);
    guest.addEventListener("did-fail-load", onFail);
    guest.addEventListener("render-process-gone", fail);
    loadTimer = setTimeout(fail, 16_000);
    // A document that finished before these listeners were attached, and the
    // navigation to the app's own player page, are both caught here.
    waitTimer = setInterval(onSource, 300);
    onSource();
    return () => {
      closed = true;
      clearTimeout(loadTimer);
      clearTimeout(pollTimer);
      clearInterval(waitTimer);
      guest.removeEventListener("dom-ready", onSource);
      guest.removeEventListener("did-fail-load", onFail);
      guest.removeEventListener("render-process-gone", fail);
    };
  }, [source, channel.key, direct, expected, onResult]);

  // A broadcaster's player has no shortcuts of its own, so the app's skip
  // controls go into it. The app's own player page (a custom channel) already
  // answers Space and the arrows, and a second handler would jump twice.
  useEffect(() => {
    const guest = guestRef.current;
    if (!guest || !source || direct) return undefined;
    const inject = () => {
      guest.executeJavaScript(SKIP_CONTROLS_JS).catch(() => {});
    };
    guest.addEventListener("dom-ready", inject);
    try {
      inject();
    } catch {}
    return () => {
      guest.removeEventListener("dom-ready", inject);
      try {
        guest.executeJavaScript(REMOVE_SKIP_CONTROLS_JS);
      } catch {}
    };
  }, [source, direct]);

  // The shortcuts must also work while the guest is not the focused frame
  // (after a click on the guide, for example). A key is only ever handled once:
  // while the guest has the focus it receives the key itself.
  useEffect(() => {
    if (!source) return undefined;
    let lastAt = 0;
    const onKey = (event) => {
      if (isInteractiveTarget(event.target)) return;
      const action = skipKeyAction(event);
      if (!action) return;
      const now = Date.now();
      if (now - lastAt < 250) return;
      lastAt = now;
      const guest = guestRef.current;
      if (!guest) return;
      event.preventDefault();
      const code =
        action === "play-pause"
          ? "(() => { const v = document.querySelector('video'); if (v) { if (v.paused) v.play(); else v.pause(); } })()"
          : `(() => { const v = document.querySelector('video'); if (v) v.currentTime = Math.max(0, Math.min(v.duration || 1e9, v.currentTime + ${action === "back" ? -10 : 10})); })()`;
      guest.executeJavaScript(code).catch(() => {});
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [source]);

  const group = channel.groups?.[0];
  const groupKey = genreId(group);
  const groupLabel = groupKey
    ? t(`iptv.genre.${groupKey}`, { defaultValue: group })
    : group;

  return (
    <>
      <div
        className={`iptv-screen__viewport player-wrap${
          fullscreen ? " player-wrap--fullscreen" : ""
        }`}
        ref={wrapRef}
      >
        {phase !== "failed" && (
          <PlayerGuest
            ref={guestRef}
            // A custom channel's guest is attached blank and pointed at the
            // app's own player page by the effect above; the guard refuses
            // 127.0.0.1 as an attach-time src.
            src={direct ? "about:blank" : channel.embed}
            partition={direct ? "persist:player" : "iptv"}
            allowfullscreen="true"
            aria-label={channel.name}
          />
        )}
        {phase === "opening" && (
          <div className="iptv-signal iptv-signal--overlay">
            <div className="spinner" aria-hidden="true" />
            <strong>{t("iptv.phase.opening")}</strong>
          </div>
        )}
        {phase === "failed" && (
          <div className="iptv-signal iptv-signal--overlay" role="alert">
            <WarningIcon />
            <strong>{t("iptv.streamFailed")}</strong>
            <p>{t("iptv.streamFailedHint")}</p>
            <button className="btn btn-ghost" type="button" onClick={onRetry}>
              {t("iptv.retry")}
            </button>
          </div>
        )}
      </div>
      <div className="iptv-screen__caption">
        <div className="iptv-screen__channel">
          <strong>{channel.name}</strong>
          <span>
            {[groupLabel, channel.quality].filter(Boolean).join(" · ") ||
              (direct ? t("iptv.custom.playlist") : "NgoLiveTV")}
          </span>
        </div>
        <span
          role="status"
          className={`iptv-screen__state${phase === "live" ? " is-live" : ""}`}
        >
          <i aria-hidden="true" /> {t(`iptv.phase.${phase}`)}
        </span>
        <button
          className="iptv-icon-button"
          type="button"
          onClick={onStop}
          title={t("iptv.stop")}
          aria-label={t("iptv.stop")}
        >
          <CloseIcon />
        </button>
      </div>
    </>
  );
}

export default function LiveTvPlayer({ attempt, onResult, onRetry, onStop }) {
  const { t } = useTranslation();
  const wrapRef = useRef(null);
  const fullscreen = usePlayerFullscreen({ active: !!attempt, wrapRef });

  return (
    <section className="iptv-screen" aria-label={t("iptv.player")}>
      {attempt ? (
        <PlaybackAttempt
          key={attempt.id}
          channel={attempt.channel}
          onResult={onResult}
          onRetry={onRetry}
          onStop={onStop}
          wrapRef={wrapRef}
          fullscreen={fullscreen}
        />
      ) : (
        <>
          <div className="iptv-screen__viewport player-wrap">
            <div className="iptv-signal">
              <SignalIcon />
              <strong>{t("iptv.standby")}</strong>
              <p>{t("iptv.standbyHint")}</p>
            </div>
          </div>
          <div className="iptv-screen__caption">
            <span className="iptv-screen__station">
              <TVIcon /> NgoLiveTV
            </span>
            <span className="iptv-screen__state">
              <i aria-hidden="true" /> {t("iptv.idle")}
            </span>
          </div>
        </>
      )}
    </section>
  );
}
