import { useMemo } from "react";
import { useTranslation } from "react-i18next";
import MediaCard from "./MediaCard";
import Shelf from "./Shelf";
import TrendingCarousel from "./TrendingCarousel";
import { useRatings, getRatingForItem } from "../utils/useRatings";
import { useMdblistRatings } from "../utils/mdblist";
import { isRestricted } from "../utils/ageRating";
import { useHomeRow } from "../utils/useHomeRows";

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
  onSelect,
  onOpenCategory,
  viewMode,
}) {
  const { t } = useTranslation();
  const isContinue = row.id === "continue";

  const { items: fetched, loading } = useHomeRow(row, {
    needed,
    apiKey,
    offline,
    history,
    enabled: !isContinue,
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
            title,
          });
      case "trendingTV":
        return () =>
          onOpenCategory?.({
            kind: "trending",
            mediaType: "tv",
            title,
          });
      case "topRated":
        return () =>
          onOpenCategory?.({
            kind: "topRated",
            mediaType: "movie",
            title,
          });
      case "recommended":
        return () =>
          onOpenCategory?.({
            kind: "recommended",
            mediaType: "movie",
            title,
          });
      default:
        return () =>
          onOpenCategory?.({
            kind: row.kind === "mdblist" ? "mdblist" : "discover",
            id: row.id,
            mediaType: row.mediaType,
            title,
            filters: row.filters,
            row,
          });
    }
  }, [isContinue, onOpenCategory, row, title]);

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
        imdbRating={mdblistRatings[key]?.imdb?.value ?? null}
        onRemove={isContinue ? onDismissContinue : undefined}
      />
    );
  };

  if (!isContinue && !loading && items.length === 0) return null;

  if (viewMode === "carousel" && items.length >= 5) {
    return (
      <TrendingCarousel
        items={items}
        title={title}
        onSelect={onSelect}
        ratingsMap={enrichedRatings}
        onViewAll={viewAll || undefined}
      />
    );
  }

  return (
    <Shelf
      title={title}
      items={items}
      renderItem={renderCard}
      onViewAll={viewAll || undefined}
      loading={loading && items.length === 0}
    />
  );
}
