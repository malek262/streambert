import { useState, useCallback, memo } from "react";
import CardActions from "./CardActions";
import { useTranslation } from "react-i18next";
import { imgUrl, isAnimeContent } from "../utils/api";
import { isUnreleasedItem } from "../utils/dates.mjs";
import PosterGenres from "./PosterGenres";
import {
  FilmIcon,
  TVIcon,
  EyeIcon,
  TrashIcon,
  WatchedIcon,
  RatingLockIcon,
  BookmarkIcon,
  BookmarkFillIcon,
} from "./Icons";
import { ImdbIcon, TmdbIcon } from "./BrandIcons";

/**
 * Poster card.
 *
 * Anatomy, identical for every item: poster with a bottom scrim, rating chip
 * bottom-left, one genre line, title (two-line clamp, fixed height), one meta
 * line, and at most one state mark — watched top-right, in-progress bar on the
 * bottom edge — plus the saved mark bottom-right. The menu trigger only exists
 * on hover or focus. Type, anime and age information live in the meta line,
 * never on the artwork.
 */
const MediaCard = memo(function MediaCard({
  item,
  onClick,
  progress,
  watched,
  onMarkWatched,
  onMarkUnwatched,
  ageRating,
  restricted,
  imdbRating,
  onRemove,
  removeLabel,
  menuItems = [],
  meta,
  historyTime,
  reason = null,
  onToggleSave,
  isSaved = false,
  watchedTitles = null,
  showType = true,
}) {
  const { t } = useTranslation();
  const title = item.title || item.name;
  const year = (item.release_date || item.first_air_date || "").slice(0, 4);
  const isTV = item.media_type === "tv";
  const isAnime = isAnimeContent(item);
  const isUnreleased = isUnreleasedItem(item);

  // IMDb first (MDBList, inline on list items or from the ratings store), TMDB
  // when there is no IMDb value. The chip is always rendered so every card has
  // the same anatomy, even for a title nobody has rated yet.
  const imdb = Number(imdbRating ?? item?._ratings?.imdb?.value);
  const hasImdb = Number.isFinite(imdb) && imdb > 0;
  const tmdb = Number(item.vote_average);
  const hasTmdb = Number.isFinite(tmdb) && tmdb > 0;
  const ratingSource = hasImdb ? "imdb" : "tmdb";
  const ratingValue = hasImdb ? imdb : hasTmdb ? tmdb : null;
  const ratingLabel =
    ratingValue == null
      ? t("mediaCard.noRating", { defaultValue: "No rating yet" })
      : ratingSource === "imdb"
        ? t("mediaCard.imdbRating", { rating: ratingValue.toFixed(1) })
        : t("mediaCard.tmdbRating", { rating: ratingValue.toFixed(1) });

  const watchedKey = isTV
    ? item.season != null && item.episode != null
      ? `tv_${item.id}_s${item.season}e${item.episode}`
      : `tv_${item.id}`
    : `movie_${item.id}`;
  const seriesKey = `tv_${item.id}`;
  const wholeSeries = isTV && (watchedKey === seriesKey || !!watched?.[seriesKey]);
  const actionKey = wholeSeries ? seriesKey : watchedKey;
  const isWatched = !!watched?.[actionKey];
  const isStarted =
    isTV &&
    !isWatched &&
    (watchedTitles
      ? watchedTitles.has(`tv_${item.id}`)
      : Object.keys(watched || {}).some((key) => key.startsWith(`tv_${item.id}_s`)));
  const canMarkWatched = Boolean(isWatched ? onMarkUnwatched : onMarkWatched);

  const [menu, setMenu] = useState(null);
  const hasMenu = canMarkWatched || !!onRemove || menuItems.length > 0;

  const openMenu = useCallback(
    (event) => {
      if (!hasMenu) return;
      event.preventDefault();
      event.stopPropagation();
      const trigger =
        event.currentTarget.querySelector(".card-menu-btn") || event.currentTarget;
      const point =
        event.type === "contextmenu" && (event.clientX || event.clientY)
          ? { x: event.clientX, y: event.clientY }
          : null;
      const keyboard = !point && event.detail === 0;
      setMenu((previous) => (previous && !point ? null : { trigger, point, keyboard }));
    },
    [hasMenu],
  );

  const activate = useCallback(() => onClick?.(), [onClick]);

  const metaLine =
    meta ||
    [
      year,
      showType ? (isTV ? t("common.series") : t("common.movie")) : null,
      isAnime ? t("mediaCard.anime") : null,
    ]
      .filter(Boolean)
      .join(" · ");

  const metaText =
    isStarted && !historyTime ? `${metaLine} · ${t("mediaCard.started")}` : metaLine;

  return (
    <>
      <div
        className={`card${isWatched ? " ep-watched" : ""}${isUnreleased ? " card--unreleased" : ""}`}
        role="button"
        tabIndex={0}
        onClick={onClick}
        onKeyDown={(event) => {
          if (event.target !== event.currentTarget || event.repeat) return;
          if (event.key === "Enter" || event.key === " ") {
            event.preventDefault();
            activate();
          }
        }}
        onContextMenu={isUnreleased ? undefined : openMenu}
      >
        <div className="card-poster">
          {item.poster_path ? (
            <img src={imgUrl(item.poster_path, "w342")} alt="" loading="lazy" />
          ) : (
            <div className="no-poster">
              {isTV ? <TVIcon /> : <FilmIcon />}
              <span className="no-poster__label">{t("mediaCard.noImage")}</span>
            </div>
          )}

          {restricted && ageRating && (
            <div className="card-age-badge card-age-badge--restricted">
              <RatingLockIcon size={9} />
              {ageRating}
            </div>
          )}

          {isUnreleased && (
            <div className="card-unreleased-overlay">
              <span className="card-unreleased-label">{t("mediaCard.unreleased")}</span>
            </div>
          )}

          {!isUnreleased && isWatched && (
            <div
              className="card-watched-badge"
              title={t("mediaCard.watchedTitle", { defaultValue: "Watched" })}
            >
              <WatchedIcon size={18} />
            </div>
          )}

          {!isUnreleased && progress > 0 && !isWatched && (
            <div
              className="card-progress"
              title={t("mediaCard.inProgressTitle", {
                percent: Math.round(Math.min(progress, 100)),
                defaultValue: "In progress — {{percent}}% watched",
              })}
            >
              <div
                className="card-progress-fill"
                style={{ width: `${Math.min(progress, 100)}%` }}
              />
            </div>
          )}

          <div className="poster-caption">
            <div
              className={`card-rating card-rating--${ratingSource}`}
              title={ratingLabel}
            >
              {ratingSource === "imdb" ? (
                <ImdbIcon height={13} />
              ) : (
                <TmdbIcon height={13} />
              )}
              <span className="card-rating__value">
                {ratingValue == null ? "–" : ratingValue.toFixed(1)}
              </span>
            </div>

            <PosterGenres item={item} />
          </div>
          {onToggleSave && !isUnreleased && (
            <button
              type="button"
              className={`card-save-btn${isSaved ? " card-save-btn--on" : ""}`}
              aria-label={isSaved ? t("movie.saved") : t("movie.save")}
              title={isSaved ? t("movie.saved") : t("movie.save")}
              aria-pressed={isSaved}
              onClick={(event) => {
                event.stopPropagation();
                onToggleSave(item);
              }}
            >
              {isSaved ? <BookmarkFillIcon /> : <BookmarkIcon />}
            </button>
          )}

          {hasMenu && !isUnreleased && (
            <button
              type="button"
              className="card-menu-btn"
              aria-label={t("mediaCard.moreActions")}
              aria-haspopup="menu"
              aria-expanded={!!menu}
              onClick={openMenu}
            >
              ⋯
            </button>
          )}
        </div>

        <div className="card-info">
          <div className="card-title" title={title}>
            {title}
          </div>
          <div className="card-year" title={metaText}>
            {metaText}
          </div>
          {historyTime && <div className="card-year">{historyTime}</div>}
          {reason && (
            <div className="card-reason" title={reason}>
              {t("mediaCard.becauseYouWatched", { title: reason })}
            </div>
          )}
        </div>
      </div>

      {menu && (
        <CardActions anchor={menu} close={setMenu} label={t("mediaCard.moreActions")}>
          {canMarkWatched &&
            (isWatched ? (
              <button
                className="context-menu-item"
                role="menuitem"
                onClick={() => {
                  onMarkUnwatched?.(actionKey);
                  setMenu(null);
                }}
              >
                <EyeIcon />
                {t(wholeSeries ? "mediaCard.undoSeries" : "mediaCard.markUnwatched")}
              </button>
            ) : (
              <button
                className="context-menu-item"
                role="menuitem"
                onClick={() => {
                  onMarkWatched?.(actionKey, item);
                  setMenu(null);
                }}
              >
                <WatchedIcon size={17} />
                {t(wholeSeries ? "mediaCard.markSeries" : "mediaCard.markWatched")}
              </button>
            ))}
          {menuItems.map((entry) => (
            <button
              className="context-menu-item"
              role="menuitem"
              key={entry.label}
              onClick={() => {
                entry.onClick?.(item);
                setMenu(null);
              }}
            >
              {entry.label === t("mediaCard.hideFromHome") && (
                <svg
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="1.8"
                  aria-hidden="true"
                >
                  <path d="M3 3l18 18M9 5c5-2 10 2 13 7l-3 4M6 6l-4 6c4 6 9 8 15 5M10 10a3 3 0 004 4" />
                </svg>
              )}
              {entry.label}
            </button>
          ))}
          {onRemove && (
            <button
              className="context-menu-item"
              role="menuitem"
              onClick={() => {
                onRemove(item);
                setMenu(null);
              }}
            >
              <TrashIcon />
              {removeLabel || t("mediaCard.removeFromContinue")}
            </button>
          )}
        </CardActions>
      )}
    </>
  );
});
export default MediaCard;
