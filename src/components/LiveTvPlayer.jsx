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

  useEffect(() => {
    const guest = guestRef.current;
    if (!guest || !source) return undefined;
    let closed = false;
    let loadTimer;
    let pollTimer;
    let begun = false;
    let session = createPlaybackSession(expected);

    const fail = () => {
      if (closed) return;
      closed = true;
      clearTimeout(loadTimer);
      clearTimeout(pollTimer);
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
    const ready = () => {
      if (closed || begun) return;
      begun = true;
      clearTimeout(loadTimer);
      setPhase("opening");
      pollTimer = setTimeout(sample, 0);
    };
    const onFail = (event) => {
      if (event.isMainFrame && event.errorCode !== -3) fail();
    };
    guest.addEventListener("dom-ready", ready);
    guest.addEventListener("did-fail-load", onFail);
    guest.addEventListener("render-process-gone", fail);
    loadTimer = setTimeout(fail, 16_000);
    // The guest may already be on the source (its src was set before this
    // effect ran), in which case dom-ready will not fire again.
    try {
      if (guest.getURL() === source) ready();
    } catch {
      // not attached yet: dom-ready will start it
    }
    return () => {
      closed = true;
      clearTimeout(loadTimer);
      clearTimeout(pollTimer);
      guest.removeEventListener("dom-ready", ready);
      guest.removeEventListener("did-fail-load", onFail);
      guest.removeEventListener("render-process-gone", fail);
    };
  }, [source, channel.key, direct, expected, onResult]);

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
          <webview
            ref={guestRef}
            // The app's own player page lives on 127.0.0.1, which the webview
            // guard refuses at attach time: the guest is attached blank and
            // then pointed at it, exactly as the film and series players do.
            src={direct ? playerUrl || "about:blank" : channel.embed}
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
