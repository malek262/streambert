import { useTranslation } from "react-i18next";
import "./PlayerServerStatus.css";

/**
 * Always-visible row naming the server and file that are playing.
 *
 * It sits just below the player instead of inside the hover controls, so the
 * viewer can check what is playing without moving the mouse and the player's
 * own top-right quality menu keeps its place.
 *
 * `current` is the verified selection only: a pending pick is never passed
 * here, because it is not playing yet.
 */
export default function PlayerServerStatus({ current, onOpen }) {
  const { t } = useTranslation();
  if (!current?.providerName) return null;

  const label = t("sources.embedwave.nowPlaying", {
    server: current.providerName,
  });

  return (
    <button
      type="button"
      className="player-server-status"
      onClick={onOpen}
      title={label}
      aria-label={label}
    >
      <span className="player-server-status__dot" aria-hidden="true" />
      <span className="player-server-status__text">
        <span className="player-server-status__server">{current.providerName}</span>
        {current.sourceLabel ? (
          <span className="player-server-status__file">{current.sourceLabel}</span>
        ) : null}
      </span>
    </button>
  );
}
