import { memo } from "react";
import { useTranslation } from "react-i18next";
import { imgUrl } from "../utils/api";
import { PlayIcon } from "./Icons";

/**
 * Wide (16:9) card for Continue Watching: what you were watching, how far you
 * got, and one control to take it off the row.
 */
const ContinueCard = memo(function ContinueCard({
  item,
  progress = 0,
  onClick,
  onRemove,
}) {
  const { t } = useTranslation();
  const title = item.title || item.name;
  const isTV = item.media_type === "tv";
  const backdrop = item.backdrop_path
    ? imgUrl(item.backdrop_path, "w780")
    : item.poster_path
      ? imgUrl(item.poster_path, "w500")
      : null;

  const episodeLabel =
    isTV && item.season != null && item.episode != null
      ? `S${item.season} · E${item.episode}${item.episodeName ? ` — ${item.episodeName}` : ""}`
      : (item.release_date || item.first_air_date || "").slice(0, 4);

  return (
    <div className="cw-card" role="button" tabIndex={0} onClick={onClick}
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
        <div className="cw-card__progress">
          <span style={{ width: `${Math.min(Math.max(progress, 0), 100)}%` }} />
        </div>
      </div>
      <div className="cw-card__info">
        <div className="cw-card__title" title={title}>
          {title}
        </div>
        <div className="cw-card__meta">
          <span>{episodeLabel}</span>
          {progress > 0 && <span>{t("continue.watchedPercent", { percent: Math.round(progress) })}</span>}
        </div>
      </div>
    </div>
  );
});
export default ContinueCard;
