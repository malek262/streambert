import { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { CloseIcon, TVIcon, WarningIcon } from "./Icons";
import {
  createPlaybackSession,
  genreId,
  stepPlayback,
} from "../utils/iptvDirectory.mjs";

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

function PlaybackAttempt({ channel, onResult, onRetry, onStop }) {
  const { t } = useTranslation();
  const guestRef = useRef(null);
  const [phase, setPhase] = useState("opening");
  const expected = channel.displayName || channel.name;

  useEffect(() => {
    const guest = guestRef.current;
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
        if (guest.getURL() !== channel.embed) return fail();
        state = await guest.executeJavaScript(VIDEO_STATE);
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
    return () => {
      closed = true;
      clearTimeout(loadTimer);
      clearTimeout(pollTimer);
      guest.removeEventListener("dom-ready", ready);
      guest.removeEventListener("did-fail-load", onFail);
      guest.removeEventListener("render-process-gone", fail);
    };
  }, [channel.embed, channel.key, expected, onResult]);

  const group = channel.groups[0];
  const groupKey = genreId(group);
  const groupLabel = groupKey
    ? t(`iptv.genre.${groupKey}`, { defaultValue: group })
    : group;

  return (
    <>
      <div className="iptv-screen__viewport player-wrap">
        {phase !== "failed" && (
          <webview
            ref={guestRef}
            src={channel.embed}
            partition="iptv"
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
            {[groupLabel, channel.quality].filter(Boolean).join(" · ") || "NgoLiveTV"}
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
  return (
    <section className="iptv-screen" aria-label={t("iptv.player")}>
      {attempt ? (
        <PlaybackAttempt
          key={attempt.id}
          channel={attempt.channel}
          onResult={onResult}
          onRetry={onRetry}
          onStop={onStop}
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
