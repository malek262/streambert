import { useState, useEffect, useRef, useCallback, memo } from "react";
import { useTranslation } from "react-i18next";
import { imgUrl, isAnimeContent } from "../utils/api";
import { isUnreleasedItem } from "../utils/dates.mjs";
import {
  FilmIcon,
  TVIcon,
  WatchedIcon,
  RatingLockIcon,
  BookmarkIcon,
  BookmarkFillIcon,
} from "./Icons";
import { ImdbIcon, TmdbIcon } from "./BrandIcons";
import { useItemProviders } from "../utils/providers";

const MENU_WIDTH = 200;
const MENU_ITEM_HEIGHT = 36;

/**
 * Poster card.
 *
 * Anatomy: poster, title, one meta line. At most three persistent overlays, in
 * fixed corners — rating bottom-left on a scrim, progress on the bottom edge,
 * watched top-left — plus the menu trigger, which only exists on hover or
 * focus. Type, anime and age information live in the meta line, never on the
 * artwork.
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
  reason = null,
  onToggleSave,
  isSaved = false,
  watchedTitles = null,
}) {
  const { t } = useTranslation();
  const providers = useItemProviders(item);
  const title = item.title || item.name;
  const year = (item.release_date || item.first_air_date || "").slice(0, 4);
  const isTV = item.media_type === "tv";
  const isAnime = isAnimeContent(item);
  const isUnreleased = isUnreleasedItem(item);

  // IMDb first (MDBList, inline on list items or from the ratings store), TMDB
  // only as a fallback when no MDBList data exists.
  const imdb = Number(imdbRating ?? item?._ratings?.imdb?.value);
  const hasImdb = Number.isFinite(imdb) && imdb > 0;
  const tmdb = Number(item.vote_average);
  const hasTmdb = Number.isFinite(tmdb) && tmdb > 0;
  const ratingSource = hasImdb ? "imdb" : hasTmdb ? "tmdb" : null;
  const ratingValue = hasImdb ? imdb : hasTmdb ? tmdb : null;

  const watchedKey = isTV
    ? item.season != null && item.episode != null
      ? `tv_${item.id}_s${item.season}e${item.episode}`
      : `tv_${item.id}`
    : `movie_${item.id}`;
  const isWatched = !!watched?.[watchedKey];
  // A series card cannot mark a single episode, but it can show that the user
  // already started (or finished) the show.
  const isStarted =
    isTV &&
    !isWatched &&
    (watchedTitles
      ? watchedTitles.has(`tv_${item.id}`)
      : Object.keys(watched || {}).some((key) =>
          key.startsWith(`tv_${item.id}_s`),
        ));
  const canMarkWatched = !isTV || (item.season != null && item.episode != null);

  const [menu, setMenu] = useState(null);
  const menuRef = useRef(null);
  const hasMenu = canMarkWatched || !!onRemove || menuItems.length > 0;

  const openMenu = useCallback(
    (event) => {
      if (!hasMenu) return;
      event.preventDefault();
      event.stopPropagation();
      const rect = event.currentTarget?.getBoundingClientRect?.();
      const x = rect ? rect.left : event.clientX;
      const y = rect ? rect.bottom + 4 : event.clientY;
      // Clamp inside the viewport: a card at the right or bottom edge used to
      // open a menu that was partially off-screen.
      const itemCount =
        (canMarkWatched ? 1 : 0) + menuItems.length + (onRemove ? 1 : 0);
      const height = itemCount * MENU_ITEM_HEIGHT + 12;
      const maxX = window.innerWidth - MENU_WIDTH - 8;
      const maxY = window.innerHeight - height - 8;
      setMenu({
        x: Math.max(8, Math.min(x, maxX)),
        y: Math.max(8, Math.min(y, maxY)),
      });
    },
    [hasMenu, canMarkWatched, menuItems.length, onRemove],
  );

  useEffect(() => {
    if (!menu) return undefined;
    const close = () => setMenu(null);
    const onKey = (event) => {
      if (event.key === "Escape") {
        setMenu(null);
        return;
      }
      if (event.key !== "ArrowDown" && event.key !== "ArrowUp") return;
      const items = menuRef.current?.querySelectorAll(".context-menu-item");
      if (!items?.length) return;
      event.preventDefault();
      const current = [...items].indexOf(document.activeElement);
      const next =
        event.key === "ArrowDown"
          ? (current + 1) % items.length
          : (current - 1 + items.length) % items.length;
      items[next]?.focus();
    };
    window.addEventListener("click", close);
    window.addEventListener("contextmenu", close);
    window.addEventListener("keydown", onKey);
    // Focus the first entry so the menu is usable from the keyboard.
    const raf = requestAnimationFrame(() => {
      menuRef.current?.querySelector(".context-menu-item")?.focus();
    });
    return () => {
      window.removeEventListener("click", close);
      window.removeEventListener("contextmenu", close);
      window.removeEventListener("keydown", onKey);
      cancelAnimationFrame(raf);
    };
  }, [menu]);

  const activate = useCallback(() => onClick?.(), [onClick]);

  const metaLine =
    meta ||
    [
      year,
      isTV ? t("common.series") : t("common.movie"),
      isAnime ? t("mediaCard.anime") : null,
    ]
      .filter(Boolean)
      .join(" · ");

  return (
    <>
      <div
        className={`card${isWatched ? " ep-watched" : ""}${isUnreleased ? " card--unreleased" : ""}`}
        role="button"
        tabIndex={0}
        onClick={onClick}
        onKeyDown={(event) => {
          if (event.key === "Enter" || event.key === " ") {
            event.preventDefault();
            activate();
          }
        }}
        onContextMenu={isUnreleased ? undefined : openMenu}
      >
        <div className={`card-poster${ratingSource ? " card-poster--rated" : ""}`}>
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
            <div className="card-watched-badge">
              <WatchedIcon size={22} />
            </div>
          )}

          {!isUnreleased && progress > 0 && !isWatched && (
            <div className="card-progress">
              <div
                className="card-progress-fill"
                style={{ width: `${Math.min(progress, 100)}%` }}
              />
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

          {providers?.logos?.length ? (
            <div className="card-providers" aria-hidden="true">
              {providers.logos.slice(0, 2).map((logo) =>
                logo.logo ? (
                  <img
                    key={logo.id ?? logo.name}
                    src={imgUrl(logo.logo, "w92")}
                    alt=""
                    loading="lazy"
                    title={logo.name}
                  />
                ) : null,
              )}
            </div>
          ) : null}

          {onToggleSave && !isUnreleased && (
            <button
              type="button"
              className={`card-save-btn${isSaved ? " card-save-btn--on" : ""}`}
              aria-label={
                isSaved ? t("movie.saved") : t("movie.save")
              }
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
              title={t("mediaCard.moreActions")}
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
          <div className="card-year">
            {metaLine}
            {isStarted ? ` · ${t("mediaCard.started")}` : null}
          </div>
          {reason && (
            <div className="card-reason" title={reason}>
              {t("mediaCard.becauseYouWatched", { title: reason })}
            </div>
          )}
        </div>
      </div>

      {menu && (
        <div
          ref={menuRef}
          className="context-menu"
          role="menu"
          aria-label={t("mediaCard.moreActions")}
          style={{ top: menu.y, left: menu.x }}
          onClick={(event) => event.stopPropagation()}
        >
          {canMarkWatched &&
            (isWatched ? (
              <button
                className="context-menu-item"
                role="menuitem"
                onClick={() => {
                  onMarkUnwatched?.(watchedKey);
                  setMenu(null);
                }}
              >
                {t("mediaCard.markUnwatched")}
              </button>
            ) : (
              <button
                className="context-menu-item"
                role="menuitem"
                onClick={() => {
                  onMarkWatched?.(watchedKey, item);
                  setMenu(null);
                }}
              >
                {t("mediaCard.markWatched")}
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
              {removeLabel || t("mediaCard.removeFromContinue")}
            </button>
          )}
        </div>
      )}
    </>
  );
});
export default MediaCard;
