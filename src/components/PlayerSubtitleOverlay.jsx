// ── App-owned subtitle overlay ───────────────────────────────────────────────
// Drawn in the host window above the <webview>, so nothing the provider does
// to its own player can remove it, and Arabic (RTL) lines are laid out
// correctly, which a native text track cannot do.

import { Fragment } from "react";
import { isRtlLanguage } from "../utils/subtitleRank.mjs";

function CueLines({ text }) {
  return String(text)
    .split("\n")
    .map((line, index) => (
      <Fragment key={index}>
        {index > 0 && <br />}
        {line}
      </Fragment>
    ));
}

export default function PlayerSubtitleOverlay({ cues, language, raised }) {
  if (!Array.isArray(cues) || cues.length === 0) return null;

  const dir = isRtlLanguage(language) ? "rtl" : "ltr";
  const top = cues.filter((cue) => cue.top);
  const bottom = cues.filter((cue) => !cue.top);

  return (
    <>
      {top.length > 0 && (
        <div className="player-subs player-subs--top" dir={dir}>
          {top.map((cue, index) => (
            <span className="player-subs__cue" key={`t-${index}-${cue.start}`}>
              <CueLines text={cue.text} />
            </span>
          ))}
        </div>
      )}
      {bottom.length > 0 && (
        <div
          className={`player-subs${raised ? " player-subs--raised" : ""}`}
          dir={dir}
        >
          {bottom.map((cue, index) => (
            <span className="player-subs__cue" key={`b-${index}-${cue.start}`}>
              <CueLines text={cue.text} />
            </span>
          ))}
        </div>
      )}
    </>
  );
}
