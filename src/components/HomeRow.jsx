import { useEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import MediaCard from "./MediaCard";
import ContinueCard from "./ContinueCard";
import Rail from "./Rail";
import Shelf from "./Shelf";
import ShelfHeader from "./ShelfHeader";
import TrendingCarousel from "./TrendingCarousel";
import { imgUrl } from "../utils/api";
import { ImdbIcon, TmdbIcon } from "./BrandIcons";
import { useRatings, getRatingForItem } from "../utils/useRatings";
import { useMdblistRatings } from "../utils/mdblist";
import { isRestricted } from "../utils/ageRating";
import { useHomeRow } from "../utils/useHomeRows";
import PosterGenres from "./PosterGenres";

/** One home row: data, ratings and the shelf (or carousel) that shows it. */
export default function HomeRow({
  row,
  needed,
  apiKey,
  offline,
  history,
  inProgress = [],
  progress = {},
  watched,
  onMarkWatched,
  onMarkUnwatched,
  onDismissContinue,
  onOpenContinue,
  onHideTitle,
  onToggleSave,
  isSaved,
  onSelect,
  onOpenCategory,
  viewMode,
  rowFilterSets,
  hideWatchedMode,
}) {
  const { t } = useTranslation();
  const isContinue = row.id === "continue";

  // Rows below the fold are not fetched until they are close to the viewport:
  // a cold start used to fire every row (and ~180 age-rating lookups) at once.
  const sentinelRef = useRef(null);
  const [visible, setVisible] = useState(isContinue);
  useEffect(() => {
    if (isContinue || visible) return undefined;
    const element = sentinelRef.current;
    if (!element || typeof IntersectionObserver === "undefined") {
      setVisible(true);
      return undefined;
    }
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) {
          setVisible(true);
          observer.disconnect();
        }
      },
      { rootMargin: "600px 0px" },
    );
    observer.observe(element);
    return () => observer.disconnect();
  }, [isContinue, visible]);

  const {
    items: fetched,
    loading,
    error,
    reload,
  } = useHomeRow(row, {
    needed,
    apiKey,
    offline,
    history,
    progress,
    watched,
    enabled: !isContinue && visible,
    rowFilterSets,
    hideWatchedMode,
  });

  const items = isContinue ? inProgress : fetched;

  const { ratingsMap, ageLimitSetting } = useRatings(items, apiKey);
  const { ratings: mdblistRatings } = useMdblistRatings(items);

  const enrichedRatings = useMemo(() => {
    const out = {};
    for (const [key, value] of Object.entries(ratingsMap)) {
      out[key] = { ...value, restricted: isRestricted(value.minAge, ageLimitSetting) };
    }
    return out;
  }, [ratingsMap, ageLimitSetting]);

  const title = row.labelKey ? t(row.labelKey, row.label) : row.label;

  const viewAll = useMemo(() => {
    if (isContinue) return null;
    switch (row.id) {
      case "trendingMovies":
        return () =>
          onOpenCategory?.({
            kind: "trending",
            mediaType: "movie",
            preview: items,
            title,
          });
      case "trendingTV":
        return () =>
          onOpenCategory?.({
            kind: "trending",
            mediaType: "tv",
            preview: items,
            title,
          });
      case "topRated":
        // Top Rated mixes movies and series, so "View all" must open both.
        return () =>
          onOpenCategory?.({
            kind: "topRated",
            mediaType: "all",
            preview: items,
            title,
          });
      case "recommended":
        return () =>
          onOpenCategory?.({
            kind: "recommended",
            mediaType: "all",
            preview: items,
            title,
          });
      default:
        return () =>
          onOpenCategory?.({
            kind: row.kind || "discover",
            preview: row.kind?.startsWith("imdb") ? items : undefined,
            id: row.id,
            mediaType: row.mediaType,
            title,
            filters: row.filters,
            row,
          });
    }
  }, [isContinue, onOpenCategory, row, title, items]);

  const renderCard = (item) => {
    const type = item.media_type === "tv" ? "tv" : "movie";
    const key = `${type}_${item.id}`;
    const rating = getRatingForItem(item, ratingsMap);
    const pk = item._pk || key;
    return (
      <MediaCard
        key={item._pk || key}
        item={item}
        onClick={() => onSelect(item)}
        progress={isContinue ? progress[pk] || 0 : 0}
        watched={watched}
        onMarkWatched={onMarkWatched}
        onMarkUnwatched={onMarkUnwatched}
        ageRating={rating.cert}
        restricted={isRestricted(rating.minAge, ageLimitSetting)}
        imdbRating={
          item._ratings?.imdb?.value ?? mdblistRatings[key]?.imdb?.value ?? null
        }
        onRemove={isContinue ? onDismissContinue : undefined}
        menuItems={
          onHideTitle && !isContinue
            ? [{ label: t("mediaCard.hideFromHome"), onClick: onHideTitle }]
            : []
        }
        reason={item._reason?.title || null}
        onToggleSave={onToggleSave}
        isSaved={isSaved ? isSaved(item) : false}
        watchedTitles={rowFilterSets?.watchedKeys || null}
      />
    );
  };

  if (!isContinue && !visible) {
    // Reserve the row's height so the page does not jump when it loads.
    return <div className="section row-sentinel" ref={sentinelRef} />;
  }

  // A row that ran out of automatic retries: keep whatever was cached on
  // screen and offer a manual retry next to it, so one failing provider never
  // empties the page.
  const errorNote =
    !isContinue && error ? (
      <div className="row-error row-error--inline">
        <span>{t("home.rowError")}</span>
        <button className="btn btn-ghost" onClick={reload} type="button">
          {t("home.offline.retry")}
        </button>
      </div>
    ) : null;

  if (!isContinue && error && items.length === 0) {
    return (
      <div className="section">
        <ShelfHeader title={title} />
        <div className="row-error">
          <span>{t("home.rowError")}</span>
          <button className="btn btn-secondary" onClick={reload} type="button">
            {t("home.offline.retry")}
          </button>
        </div>
      </div>
    );
  }

  if (!isContinue && !loading && items.length === 0) return null;

  // Continue Watching is a strip of wide cards: what you were watching, how far
  // you got, and one control to take it off the row.
  if (isContinue) {
    return (
      <div className="section">
        <ShelfHeader title={title} />
        <Rail label={title}>
          {items.slice(0, 20).map((item) => (
            <ContinueCard
              key={item._pk || `${item.media_type}_${item.id}`}
              item={item}
              progress={progress[item._pk] || 0}
              next={item._next || null}
              onClick={() => (onOpenContinue || onSelect)(item)}
              onRemove={onDismissContinue}
            />
          ))}
        </Rail>
      </div>
    );
  }

  if (row.id === "top10") {
    return <RankedShelf {...{ items, title, ratingsMap, mdblistRatings, onSelect }} />;
  }

  if (viewMode === "carousel" && items.length >= 5) {
    return (
      <TrendingCarousel
        items={items}
        title={title}
        onSelect={onSelect}
        ratingsMap={enrichedRatings}
        imdbRatings={mdblistRatings}
        onViewAll={viewAll || undefined}
      />
    );
  }

  return (
    <>
      <Shelf
        title={title}
        items={items}
        renderItem={renderCard}
        onViewAll={viewAll || undefined}
        loading={loading && items.length === 0}
      />
      {errorNote}
    </>
  );
}

export function RankedShelf({ items, title, ratingsMap, mdblistRatings, onSelect }) {
  const { t } = useTranslation();
  return (
    <div className="section">
      <ShelfHeader title={title} />
      <Rail label={title} className="rail--ranked">
        {items.slice(0, 10).map((item, index) => {
          const type = item.media_type === "tv" ? "tv" : "movie";
          const key = `${type}_${item.id}`;
          const rating = getRatingForItem(item, ratingsMap);
          const imdb = Number(mdblistRatings?.[key]?.imdb?.value);
          const value = imdb > 0 ? imdb : Number(item.vote_average);
          const name = item.title || item.name;
          const year = (item.release_date || item.first_air_date || "").slice(0, 4);
          const subtitle = [year, t(type === "tv" ? "common.series" : "common.movie")]
            .filter(Boolean)
            .join(" · ");
          return (
            <button
              type="button"
              className={`rank-card${index === 0 ? " rank-card--top" : ""}`}
              key={key}
              onClick={() => onSelect(item)}
              aria-label={`${index + 1}. ${name}`}
            >
              <span className="rank-card__num" aria-hidden="true">
                {index + 1}
              </span>
              <span className="rank-card__poster">
                {item.poster_path ? (
                  <img src={imgUrl(item.poster_path, "w342")} alt="" loading="lazy" />
                ) : (
                  <span className="rank-card__placeholder">{name}</span>
                )}
                <span className="poster-caption">
                  {value > 0 && (
                    <span className="card-rating">
                      {imdb > 0 ? <ImdbIcon height={13} /> : <TmdbIcon height={13} />}
                      <span className="card-rating__value">{value.toFixed(1)}</span>
                    </span>
                  )}
                  <PosterGenres item={item} />
                </span>
                {rating?.cert && <span className="rank-card__cert">{rating.cert}</span>}
              </span>
              <span className="rank-card__title" title={name}>
                {name}
              </span>
              <span className="rank-card__meta">{subtitle}</span>
            </button>
          );
        })}
      </Rail>
    </div>
  );
}
