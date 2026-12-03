import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import MediaCard from "../components/MediaCard";
import TmdbFilters from "../components/TmdbFilters";
import { BackIcon, ChevronRightIcon } from "../components/Icons";
import { fetchDiscover, tmdbFetch } from "../utils/api";
import {
  dedupeMediaItems,
  getDiscoverSorts,
  hasNextPage,
  normalizeDiscoverFilters,
} from "../utils/discovery.mjs";
import { useRatings, getRatingForItem } from "../utils/useRatings";
import { isRestricted } from "../utils/ageRating";

const DEFAULT_FILTERS = normalizeDiscoverFilters();

function addMediaType(results, mediaType) {
  return (results || []).map((item) => ({ ...item, media_type: mediaType }));
}

function hasActiveFilters(filters) {
  return Object.entries(filters).some(([key, value]) => {
    if (key === "sortBy") return value !== DEFAULT_FILTERS.sortBy;
    if (key === "watchRegion") return value !== DEFAULT_FILTERS.watchRegion;
    if (key === "genreMatch") return value !== DEFAULT_FILTERS.genreMatch;
    if (key === "includeAdult") return value === true;
    return value !== "";
  });
}

function getRecommendationSources(history = []) {
  const cutoff = Date.now() - 30 * 24 * 60 * 60 * 1000;
  const seen = new Set();
  return [...history]
    .filter((item) => item?.id && (!item.watchedAt || item.watchedAt > cutoff))
    .sort((a, b) => (b.watchedAt || 0) - (a.watchedAt || 0))
    .filter((item) => {
      const key = `${item.media_type || "movie"}:${item.id}`;
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    })
    .slice(0, 5);
}

export default function DiscoverPage({
  category,
  apiKey,
  onSelect,
  onBack,
  watched,
  onMarkWatched,
  onMarkUnwatched,
  offline,
  history = [],
}) {
  const { t } = useTranslation();
  const [mediaType, setMediaType] = useState(
    category?.mediaType === "tv" ? "tv" : "movie",
  );
  const [filters, setFilters] = useState(() =>
    normalizeDiscoverFilters(category?.filters || {}),
  );
  const [appliedFilters, setAppliedFilters] = useState(filters);
  const [items, setItems] = useState([]);
  const [page, setPage] = useState(0);
  const [totalPages, setTotalPages] = useState(1);
  const [totalResults, setTotalResults] = useState(0);
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [error, setError] = useState(null);
  const requestId = useRef(0);
  const requestController = useRef(null);

  const allItems = useMemo(() => items, [items]);
  const { ratingsMap, ageLimitSetting } = useRatings(allItems, apiKey);

  const loadPage = useCallback(
    async (nextPage, append, signal) => {
      if (!apiKey || offline) {
        setLoading(false);
        setLoadingMore(false);
        return;
      }
      const id = ++requestId.current;
      if (append) setLoadingMore(true);
      else setLoading(true);
      setError(null);

      try {
        const useRecommendations =
          category?.kind === "recommended" && !hasActiveFilters(appliedFilters);
        const recommendationSources = useRecommendations
          ? getRecommendationSources(history)
          : [];
        const useDiscover =
          category?.kind === "discover" || hasActiveFilters(appliedFilters);
        const path = useDiscover || useRecommendations
          ? null
          : category?.kind === "topRated"
            ? `/${mediaType}/top_rated?page=${nextPage}`
            : `/${mediaType === "tv" ? "trending/tv" : "trending/movie"}/week?page=${nextPage}`;
        const data = useRecommendations
          ? await Promise.all(
              recommendationSources.map(async (source) => {
                const type = source.media_type === "tv" ? "tv" : "movie";
                try {
                  const recommendations = await tmdbFetch(
                    `/${type}/${source.id}/recommendations?page=${nextPage}`,
                    apiKey,
                    { signal },
                  );
                  const results = recommendations?.results || [];
                  if (results.length > 0) {
                    return results.map((item) => ({
                      ...item,
                      media_type: type,
                    }));
                  }
                  const similar = await tmdbFetch(
                    `/${type}/${source.id}/similar?page=${nextPage}`,
                    apiKey,
                    { signal },
                  );
                  return (similar?.results || []).map((item) => ({
                    ...item,
                    media_type: type,
                  }));
                } catch (sourceError) {
                  if (sourceError?.name === "AbortError") throw sourceError;
                  return [];
                }
              }),
            ).then((groups) => ({
              page: nextPage,
              total_pages: recommendationSources.length > 0 ? 5 : 1,
              results: dedupeMediaItems(groups.flat()).filter(
                (item) =>
                  item.media_type === mediaType &&
                  !history.some(
                    (entry) =>
                      entry.id === item.id &&
                      (entry.media_type || "movie") === item.media_type,
                  ),
              ),
            }))
          : useDiscover
          ? await fetchDiscover(
              mediaType,
              { ...appliedFilters, page: nextPage },
              apiKey,
              { signal },
            )
          : await tmdbFetch(path, apiKey, { signal });

        if (id !== requestId.current) return;
        const normalized = dedupeMediaItems(
          category?.kind === "recommended" && !hasActiveFilters(appliedFilters)
            ? data?.results || []
            : addMediaType(data?.results, mediaType),
        );
        setItems((previous) =>
          append ? dedupeMediaItems([...previous, ...normalized]) : normalized,
        );
        setPage(data?.page || nextPage);
        setTotalPages(Math.min(data?.total_pages || 1, 500));
        setTotalResults(data?.total_results || 0);
      } catch (err) {
        if (err?.name !== "AbortError" && id === requestId.current) {
          setError(err);
        }
      } finally {
        if (id === requestId.current) {
          setLoading(false);
          setLoadingMore(false);
        }
      }
    },
    [apiKey, appliedFilters, category?.kind, history, mediaType, offline],
  );

  useEffect(() => {
    const controller = new AbortController();
    requestController.current = controller;
    setItems([]);
    setPage(0);
    setTotalResults(0);
    loadPage(1, false, controller.signal);
    return () => {
      controller.abort();
      requestController.current?.abort();
      if (requestController.current === controller) {
        requestController.current = null;
      }
      requestId.current += 1;
    };
  }, [loadPage, category?.id]);

  const applyFilters = useCallback(
    (nextFilters = filters) => {
      setAppliedFilters(normalizeDiscoverFilters(nextFilters));
    },
    [filters],
  );

  const clearFilters = useCallback(() => {
    const next = normalizeDiscoverFilters({});
    setFilters(next);
    setAppliedFilters(next);
  }, []);

  const resetFilters = useCallback(() => {
    const next = normalizeDiscoverFilters(category?.filters || {});
    setFilters(next);
    setAppliedFilters(next);
  }, [category?.filters]);

  const switchMediaType = useCallback((nextType) => {
    const currentSort = appliedFilters.sortBy;
    const translatedSort =
      nextType === "tv"
        ? currentSort.replace("primary_release_date", "first_air_date")
        : currentSort.replace("first_air_date", "primary_release_date");
    const nextSort = getDiscoverSorts(nextType).includes(translatedSort)
      ? translatedSort
      : "popularity.desc";
    setMediaType(nextType);
    setFilters((current) => ({
      ...current,
      sortBy: nextSort,
      withGenres: "",
      withoutGenres: "",
      networks: "",
      releaseDateGte: "",
      releaseDateLte: "",
    }));
    setAppliedFilters((current) => ({
      ...current,
      sortBy: nextSort,
      withGenres: "",
      withoutGenres: "",
      networks: "",
      releaseDateGte: "",
      releaseDateLte: "",
    }));
  }, [appliedFilters.sortBy]);

  const loadMore = () => {
    if (!loadingMore && !loading && hasNextPage(page, totalPages)) {
      requestController.current?.abort();
      const controller = new AbortController();
      requestController.current = controller;
      loadPage(page + 1, true, controller.signal);
    }
  };

  const title = category?.title || t("discover.title");
  const canSwitchMediaType =
    category?.kind === "topRated" ||
    category?.kind === "recommended" ||
    (category?.kind === "discover" && !category?.id);

  return (
    <div className="discover-page fade-in">
      <div className="discover-header">
        <button className="btn btn-ghost" onClick={onBack}>
          <BackIcon /> {t("discover.back")}
        </button>
        <div>
          <div className="discover-eyebrow">{t("discover.eyebrow")}</div>
          <h1 className="discover-title">{title}</h1>
          <div className="discover-subtitle">
            {t(mediaType === "tv" ? "discover.seriesSubtitle" : "discover.movieSubtitle")}
          </div>
          {canSwitchMediaType && (
            <div className="discover-type-switch" role="group">
              {["movie", "tv"].map((type) => (
                <button
                  type="button"
                  key={type}
                  className={mediaType === type ? "active" : ""}
                  onClick={() => switchMediaType(type)}
                >
                  {t(type === "tv" ? "common.series" : "common.movie")}
                </button>
              ))}
            </div>
          )}
        </div>
      </div>

      {!offline && apiKey && (
        <TmdbFilters
          mediaType={mediaType}
          value={filters}
          onChange={setFilters}
          onApply={applyFilters}
          onClear={clearFilters}
          onReset={category?.filters ? resetFilters : null}
          presetBaseFilters={category?.filters || {}}
          apiKey={apiKey}
        />
      )}

      {error && (
        <div className="discover-state discover-state--error">
          <span>{t("discover.error")}</span>
          <button
            className="btn btn-secondary"
            onClick={() => applyFilters(appliedFilters)}
          >
            {t("discover.retry")}
          </button>
        </div>
      )}

      {loading ? (
        <div className="loader"><div className="spinner" /></div>
      ) : !apiKey || offline ? (
        <div className="discover-state">
          <span>{t(offline ? "discover.offline" : "discover.apiKeyRequired")}</span>
        </div>
      ) : items.length === 0 ? (
        <div className="discover-state"><span>{t("discover.noResults")}</span></div>
      ) : (
        <>
          <div className="discover-results-meta">
            <span>{t("discover.results", { count: totalResults || items.length })}</span>
            <span>{t("discover.page", { page })}</span>
          </div>
          <div className="cards-grid discover-grid">
            {items.map((item) => {
              const rating = getRatingForItem(item, ratingsMap);
              return (
                <MediaCard
                  key={`${item.media_type}_${item.id}`}
                  item={item}
                  onClick={() => onSelect(item)}
                  progress={0}
                  watched={watched}
                  onMarkWatched={onMarkWatched}
                  onMarkUnwatched={onMarkUnwatched}
                  ageRating={rating.cert}
                  restricted={isRestricted(rating.minAge, ageLimitSetting)}
                />
              );
            })}
          </div>
          <div className="discover-pagination">
            {hasNextPage(page, totalPages) ? (
              <button className="btn btn-primary" onClick={loadMore} disabled={loadingMore}>
                {loadingMore ? t("discover.loadingMore") : t("discover.loadMore")}
                {!loadingMore && <ChevronRightIcon size={16} />}
              </button>
            ) : (
              <span className="discover-end">{t("discover.endOfResults")}</span>
            )}
          </div>
        </>
      )}
    </div>
  );
}
