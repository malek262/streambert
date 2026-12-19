import { memo } from "react";
import { useTranslation } from "react-i18next";
import { imgUrl } from "../utils/api";
import { PlayIcon, BookmarkFillIcon } from "./Icons";

/**
 * Wide (16:9) card for Continue Watching: what you were watching, how far you
 * got, and one control to take it off the row.
 *
 * Footer: title on line 1; line 2 splits into the episode label on the left and
 * the percentage on the right in tabular figures. A movie has no episode label
 * and the percentage still sits on the right. The 4px bar sits directly under
 * the image.
 *
 * When the latest episode is finished and the series has more episodes, the
 * card switches to "Next: S1 · E2" instead of disappearing from the row.
 */
const ContinueCard = memo(function ContinueCard({
  item,
  progress = 0,
  next = null,
  onClick,
  onRemove,
  isSaved = false,
  onToggleSave,
}) {
  const { t } = useTranslation();
  const title = item.title || item.name;
  const isTV = item.media_type === "tv";
  const backdrop = item.backdrop_path
    ? imgUrl(item.backdrop_path, "w780")
    : item.poster_path
      ? imgUrl(item.poster_path, "w500")
      : null;

  const season = next ? next.season : item.season;
  const episode = next ? next.episode : item.episode;

  const hasEpisodeLabel = isTV && season != null && episode != null;
  const episodeLabel = hasEpisodeLabel
    ? `S${season} · E${episode}${!next && item.episodeName ? ` — ${item.episodeName}` : ""}`
    : "";
  const leftLabel = next ? `${t("continue.nextUp")} · ${episodeLabel}` : episodeLabel;
  const percent = Math.round(Math.min(Math.max(progress, 0), 100));
  const percentTitle = t("continue.watchedPercent", { percent });

  return (
    <div
      className="cw-card"
      role="button"
      tabIndex={0}
      onClick={onClick}
      onKeyDown={(event) => {
        if (event.key === "Enter" || event.key === " ") {
          event.preventDefault();
          onClick?.();
        }
      }}
    >
      <div className="cw-card__art">
        {backdrop ? (
          <img src={backdrop} alt="" loading="lazy" />
        ) : (
          <div className="cw-card__placeholder">{title}</div>
        )}
        <div className="cw-card__scrim" />
        <div className="cw-card__play">
          <PlayIcon />
        </div>
        <span className="cw-card__resume">
          {t("continue.resume", { defaultValue: "Resume" })}
        </span>
        {isSaved && (
          <button
            type="button"
            className="card-save-btn card-save-btn--on"
            aria-label={t("movie.saved")}
            title={t("movie.saved")}
            aria-pressed
            onClick={(event) => {
              event.stopPropagation();
              onToggleSave?.(item);
            }}
          >
            <BookmarkFillIcon />
          </button>
        )}
        {onRemove && (
          <button
            type="button"
            className="cw-card__remove"
            title={t("mediaCard.removeFromContinue")}
            aria-label={t("mediaCard.removeFromContinue")}
            onClick={(event) => {
              event.stopPropagation();
              onRemove(item);
            }}
          >
            ✕
          </button>
        )}
      </div>
      {!next && (
        <div
          className="cw-card__progress"
          title={percentTitle}
          role="progressbar"
          aria-valuenow={percent}
          aria-valuemin={0}
          aria-valuemax={100}
        >
          <span style={{ width: `${percent}%` }} />
        </div>
      )}
      <div className="cw-card__info">
        <div className="cw-card__title" title={title}>
          {title}
        </div>
        <div className="cw-card__meta">
          <span className="cw-card__label" title={leftLabel || undefined}>
            {leftLabel}
          </span>
          {!next && progress > 0 && (
            <span className="cw-card__pct" title={percentTitle}>
              {percent}%
            </span>
          )}
        </div>
      </div>
    </div>
  );
});
export default ContinueCard;
