import { useState, useEffect, useRef, useCallback, memo } from "react";
import { useTranslation } from "react-i18next";
import { imgUrl, isAnimeContent } from "../utils/api";
import { isUnreleasedItem } from "../utils/dates.mjs";
import {
  PlayIcon,
  FilmIcon,
  TVIcon,
  WatchedIcon,
  RatingShieldIcon,
  RatingLockIcon,
} from "./Icons";
import { ImdbIcon, TmdbIcon } from "./BrandIcons";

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
}) {
  const { t } = useTranslation();
  const title = item.title || item.name;
  const year = (item.release_date || item.first_air_date || "").slice(0, 4);
  const isTV = item.media_type === "tv";
  const isAnime = isAnimeContent(item);

  // IMDb first (MDBList, inline on list items or from the ratings store), TMDB
  // only as a fallback when no MDBList data exists.
  const imdb = Number(imdbRating ?? item?._ratings?.imdb?.value);
  const hasImdb = Number.isFinite(imdb) && imdb > 0;
  const tmdb = Number(item.vote_average);
  const hasTmdb = Number.isFinite(tmdb) && tmdb > 0;
  const ratingSource = hasImdb ? "imdb" : hasTmdb ? "tmdb" : null;
  const ratingValue = hasImdb ? imdb : hasTmdb ? tmdb : null;

  // Unreleased detection
  const isUnreleased = isUnreleasedItem(item);

  // Build watched key for TV cards from Continue Watching we get season/episode
  const watchedKey = isTV
    ? item.season != null && item.episode != null
      ? `tv_${item.id}_s${item.season}e${item.episode}`
      : `tv_${item.id}`
    : `movie_${item.id}`;

  const isWatched = !!watched?.[watchedKey];

  // Context menu state
  const [menu, setMenu] = useState(null); // { x, y }
  const menuRef = useRef(null);

  // For TV series cards without a specific episode, watched marking is disabled
  const canMarkWatched = !isTV || (item.season != null && item.episode != null);
  const canOpenMenu = canMarkWatched || !!onRemove;

  const openMenu = useCallback(
    (e) => {
      if (!canOpenMenu) return; // nothing to offer for a whole series
      e.preventDefault();
      e.stopPropagation();
      setMenu({ x: e.clientX, y: e.clientY });
    },
    [canOpenMenu],
  );

  useEffect(() => {
    if (!menu) return;
    const close = () => setMenu(null);
    window.addEventListener("click", close);
    window.addEventListener("contextmenu", close);
    return () => {
      window.removeEventListener("click", close);
      window.removeEventListener("contextmenu", close);
    };
  }, [menu]);

  const handleMarkWatched = (e) => {
    e.stopPropagation();
    onMarkWatched?.(watchedKey);
    setMenu(null);
  };
  const handleMarkUnwatched = (e) => {
    e.stopPropagation();
    onMarkUnwatched?.(watchedKey);
    setMenu(null);
  };
  const handleRemove = (e) => {
    e.stopPropagation();
    onRemove?.(item);
    setMenu(null);
  };

  const episodeLabel =
    isTV && item.season != null && item.episode != null
      ? `S${item.season}E${item.episode}${item.episodeName ? ` · ${item.episodeName}` : ""}`
      : null;

  return (
    <>
      <div
        className={`card${isWatched ? " ep-watched" : ""}${isUnreleased ? " card--unreleased" : ""}`}
        onClick={onClick}
        onContextMenu={isUnreleased ? undefined : openMenu}
      >
        <div className={`card-poster${ratingSource ? " card-poster--rated" : ""}`}>
          {item.poster_path ? (
            <img
              src={imgUrl(item.poster_path, "w342")}
              alt={title}
              loading="lazy"
            />
          ) : (
            <div className="no-poster">
              {isTV ? <TVIcon /> : <FilmIcon />}
              <span style={{ fontSize: 10, color: "var(--text3)" }}>
                {t("mediaCard.noImage")}
              </span>
            </div>
          )}
          {ageRating && (
            <div
              className={`card-age-badge${restricted ? " card-age-badge--restricted" : ""}`}
            >
              {restricted ? (
                <RatingLockIcon size={9} />
              ) : (
                <RatingShieldIcon size={9} />
              )}
              {ageRating}
            </div>
          )}
          {onRemove && (
            <button
              className="card-remove-btn"
              title={t("mediaCard.removeFromContinue")}
              aria-label={t("mediaCard.removeFromContinue")}
              onClick={handleRemove}
            >
              ✕
            </button>
          )}

          <div className="card-overlay">
            {isUnreleased ? (
              <div className="card-unreleased-overlay">
                <span className="card-unreleased-label">{t("mediaCard.unreleased")}</span>
              </div>
            ) : (
              <div className="card-play">
                <PlayIcon />
              </div>
            )}
          </div>
          {!isUnreleased && progress > 0 && !isWatched && (
            <div className="card-progress">
              <div
                className="card-progress-fill"
                style={{ width: `${Math.min(progress, 100)}%` }}
              />
            </div>
          )}
          {!isUnreleased && isWatched && (
            <div className="card-watched-badge">
              <WatchedIcon size={26} />
            </div>
          )}
          {ratingSource && (
            <div
              className={`card-rating card-rating--${ratingSource}`}
              title={
                ratingSource === "imdb"
                  ? t("mediaCard.imdbRating", { rating: ratingValue.toFixed(1) })
                  : t("mediaCard.tmdbRating", { rating: ratingValue.toFixed(1) })
              }
            >
              {ratingSource === "imdb" ? (
                <ImdbIcon height={13} />
              ) : (
                <TmdbIcon height={13} />
              )}
              <span className="card-rating__value">{ratingValue.toFixed(1)}</span>
            </div>
          )}
        </div>
        <div className="card-info">
          <div className="card-title" title={title}>
            {title}
          </div>
          <div className="card-year">
            {episodeLabel ||
              `${year} · ${isTV ? t("common.series") : t("common.movie")}`}
          </div>
        </div>
        <span
          className={`card-badge${isUnreleased ? " card-badge--unreleased" : ""}${isAnime && !isUnreleased ? " card-badge--anime" : ""}`}
        >
          {isUnreleased
            ? t("mediaCard.badgeSoon")
            : isAnime
              ? t("mediaCard.badgeAnime")
              : isTV
                ? t("mediaCard.badgeTV")
                : t("mediaCard.badgeHD")}
        </span>
      </div>

      {menu && (
        <div
          ref={menuRef}
          className="context-menu"
          style={{ top: menu.y, left: menu.x }}
          onClick={(e) => e.stopPropagation()}
        >
          {canMarkWatched &&
            (isWatched ? (
              <button className="context-menu-item" onClick={handleMarkUnwatched}>
                {t("mediaCard.markUnwatched")}
              </button>
            ) : (
              <button className="context-menu-item" onClick={handleMarkWatched}>
                {t("mediaCard.markWatched")}
              </button>
            ))}
          {onRemove && (
            <button className="context-menu-item" onClick={handleRemove}>
              {t("mediaCard.removeFromContinue")}
            </button>
          )}
        </div>
      )}
    </>
  );
});
export default MediaCard;
