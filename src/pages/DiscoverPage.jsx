import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import MediaCard from "../components/MediaCard";
import DiscoverBuilder from "../components/discover/DiscoverBuilder";
import { BackIcon, ChevronRightIcon } from "../components/Icons";
import { fetchDiscover, tmdbFetch } from "../utils/api";
import { dedupeMediaItems, MOVIE_GENRES, TV_GENRES } from "../utils/discovery.mjs";
import {
  applyPreset,
  catalogEntries,
  createModel,
  fromTmdbFilters,
  getPresets,
  hasCustomFilters,
  LIST_FILTER_KEYS,
  LIST_SORT_OPTIONS,
  SEARCH_FILTER_KEYS,
  sortOptionsFor,
  switchBackend,
  toListSort,
  toMdblistParams,
  toTmdbFilters,
} from "../utils/discoveryModel.mjs";
import { availableSorts, sortItems } from "../utils/mediaSort.mjs";
import { applyLocalFilters } from "../utils/localFilters.mjs";
import {
  enrichItems,
  fetchListEntries,
  getMdblistKey,
  hydrateItems,
  isUnreleased,
  itemKey,
  itemsFromEntries,
  listGenreVocabulary,
  listMediaTypes,
  mdblistCall,
  rememberListRatings,
  useMdblistRatings,
} from "../utils/mdblist";
import { useRatings, getRatingForItem } from "../utils/useRatings";
import { isRestricted } from "../utils/ageRating";

const LIST_PAGE_SIZE = 60;
const CATALOG_PAGE_SIZE = 40;
const MIN_RELEASED_ITEMS = 20;
const MAX_BACKFILL_PAGES = 3;
const LIST_MAX_ITEMS = 1000;

const withType = (items, mediaType) =>
  (items || []).map((item) => ({ ...item, media_type: mediaType }));

const releasedOnly = (items, model) =>
  model.releasedOnly ? items.filter((item) => !isUnreleased(item)) : items;

const initialListType = (category) => {
  if (category?.mediaType === "tv") return "tv";
  if (category?.mediaType === "movie") return "movie";
  return "all";
};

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
  const isList = category?.kind === "mdblist";
  const canSwitchType =
    !isList &&
    (category?.kind === "topRated" ||
      category?.kind === "recommended" ||
      (category?.kind === "discover" && !category?.id));

  const [mediaType, setMediaType] = useState(() =>
    isList
      ? initialListType(category)
      : category?.mediaType === "tv"
        ? "tv"
        : "movie",
  );
  const [mode, setMode] = useState("browse");
  const initialModel = useCallback(
    () =>
      category?.filters
        ? fromTmdbFilters(category.filters)
        : createModel({
            backend: isList ? "mdblist" : "tmdb",
            sort: isList ? "rank" : "popularity",
          }),
    [category?.filters, isList],
  );
  const [draft, setDraft] = useState(initialModel);
  const [applied, setApplied] = useState(draft);

  // ── Browse / catalog / search state (server driven) ────────────────────────
  const [items, setItems] = useState([]);
  const [pager, setPager] = useState({ kind: "page", value: 0, next: 1 });
  const [hasMore, setHasMore] = useState(false);
  const [loading, setLoading] = useState(!isList);
  const [loadingMore, setLoadingMore] = useState(false);
  const [error, setError] = useState(null);
  const [hasKey, setHasKey] = useState(false);
  const [mdblistGenres, setMdblistGenres] = useState([]);
  const [query, setQuery] = useState("");
  const [searchYear, setSearchYear] = useState("");
  const [searchToken, setSearchToken] = useState(0);

  // ── List state (one request, everything else in memory) ────────────────────
  const [listEntries, setListEntries] = useState([]);
  const [listLoading, setListLoading] = useState(isList);
  const [listError, setListError] = useState(null);
  const [listSource, setListSource] = useState(null);
  const [listTruncated, setListTruncated] = useState(false);
  const [visibleCount, setVisibleCount] = useState(LIST_PAGE_SIZE);
  const [meta, setMeta] = useState({});

  const activeIdRef = useRef(0);
  const controllerRef = useRef(null);
  const mountedRef = useRef(true);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  useEffect(() => {
    let cancelled = false;
    getMdblistKey().then((key) => {
      if (!cancelled) setHasKey(Boolean(key));
    });
    return () => {
      cancelled = true;
    };
  }, []);

  // MDBList genre vocabulary (slugs) for the catalog backend.
  useEffect(() => {
    if (!hasKey || isList) return undefined;
    let cancelled = false;
    mdblistCall("genres", {}).then((result) => {
      if (cancelled || !result.ok) return;
      const rows = Array.isArray(result.data) ? result.data : [];
      setMdblistGenres(
        rows
          .filter((row) => row?.slug && row?.title)
          .map((row) => ({ id: row.slug, name: row.title })),
      );
    });
    return () => {
      cancelled = true;
    };
  }, [hasKey, isList]);

  const listGenres = useMemo(
    () => (isList ? listGenreVocabulary(listEntries) : []),
    [isList, listEntries],
  );

  const genres = useMemo(() => {
    // Search results are TMDB-shaped whichever backend answered.
    if (mode === "search") return mediaType === "tv" ? TV_GENRES : MOVIE_GENRES;
    if (isList) return listGenres;
    if (applied.backend === "mdblist") return mdblistGenres;
    return mediaType === "tv" ? TV_GENRES : MOVIE_GENRES;
  }, [applied.backend, isList, listGenres, mdblistGenres, mediaType, mode]);

  const presets = useMemo(
    () => getPresets(applied.backend, mediaType === "tv" ? "tv" : "movie"),
    [applied.backend, mediaType],
  );

  // ── List: fetch the whole list once ────────────────────────────────────────
  // Unreleased titles are excluded by the API itself (released_to), because a
  // list payload only carries a release year and cannot be filtered precisely
  // in memory. Turning that filter off is the one change that costs a request.
  const listKey = JSON.stringify(category?.row?.list || {});
  const releasedTo = applied.releasedOnly
    ? new Date().toISOString().slice(0, 10)
    : undefined;

  useEffect(() => {
    if (!isList) return undefined;
    const controller = new AbortController();
    setListLoading(true);
    setListError(null);
    setListEntries([]);
    setMeta({});
    setVisibleCount(LIST_PAGE_SIZE);
    fetchListEntries(category?.row?.list, {
      maxItems: LIST_MAX_ITEMS,
      releasedTo,
      signal: controller.signal,
    })
      .then((result) => {
        if (controller.signal.aborted) return;
        if (!result.ok) {
          setListError(
            Object.assign(new Error(result.error || "List unavailable"), {
              status: result.status,
            }),
          );
          setListEntries([]);
          setListLoading(false);
          return;
        }
        rememberListRatings(result.entries);
        setListEntries(result.entries);
        setListSource(result.source);
        setListTruncated(result.truncated);
        setListLoading(false);
      })
      .catch((listError) => {
        if (controller.signal.aborted) return;
        setListError(listError);
        setListEntries([]);
        setListLoading(false);
      });
    return () => controller.abort();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isList, listKey, releasedTo]);

  // A list can only be filtered by the types it actually contains.
  const listTypes = useMemo(() => listMediaTypes(listEntries), [listEntries]);

  useEffect(() => {
    if (!isList || !listEntries.length) return;
    if (listTypes.size === 1) {
      const only = listTypes.has("show") ? "tv" : "movie";
      if (mediaType !== only) setMediaType(only);
      return;
    }
    if (mediaType !== "all" && !listTypes.has(mediaType === "tv" ? "show" : "movie")) {
      setMediaType("all");
    }
  }, [isList, listEntries.length, listTypes, mediaType]);

  const mediaTypeOptions = useMemo(() => {
    if (!isList) return null;
    return listTypes.size > 1 ? ["all", "movie", "tv"] : null;
  }, [isList, listTypes]);

  const listItems = useMemo(() => itemsFromEntries(listEntries), [listEntries]);

  const filteredList = useMemo(() => {
    let list = listItems;
    if (mediaType !== "all") {
      const wanted = mediaType === "tv" ? "tv" : "movie";
      list = list.filter((item) => item.media_type === wanted);
    }
    if (mode === "search") {
      const text = query.trim().toLowerCase();
      const year = searchYear.trim();
      if (text) {
        list = list.filter((item) =>
          String(item.title || item.name || "")
            .toLowerCase()
            .includes(text),
        );
      }
      if (year) {
        list = list.filter(
          (item) =>
            String(item.release_date || item.first_air_date || "").slice(0, 4) ===
            year,
        );
      }
    }
    return applyLocalFilters(list, applied);
  }, [applied, listItems, mediaType, mode, query, searchYear]);

  const listSortKey = toListSort(applied).client;
  const sortedList = useMemo(
    () => sortItems(filteredList, listSortKey, applied.order),
    [applied.order, filteredList, listSortKey],
  );
  const visibleList = useMemo(
    () => sortedList.slice(0, visibleCount),
    [sortedList, visibleCount],
  );
  const renderedList = useMemo(
    () => visibleList.map((item) => meta[itemKey(item)] || item),
    [meta, visibleList],
  );

  // Sort options a list can really apply: only keys with data behind them.
  const sortOptions = useMemo(() => {
    if (!isList) {
      return sortOptionsFor(draft.backend, mediaType === "tv" ? "tv" : "movie");
    }
    const keys = LIST_SORT_OPTIONS.map((option) => option.client).filter(Boolean);
    const usable = new Set(availableSorts(listItems, keys));
    return LIST_SORT_OPTIONS.filter(
      (option) => option.client && usable.has(option.client),
    );
  }, [draft.backend, isList, listItems, mediaType]);

  // Keep the selected sort valid for the current mode / source.
  useEffect(() => {
    if (sortOptions.some((option) => option.key === draft.sort)) return;
    const fallback = sortOptions[0]?.key || "popularity";
    setDraft((current) => ({ ...current, sort: fallback }));
    setApplied((current) => ({ ...current, sort: fallback }));
  }, [draft.sort, sortOptions]);

  // Titles in the metadata language and missing artwork come from TMDB, cached.
  const renderedKey = useMemo(
    () => renderedList.map((item) => itemKey(item)).join(","),
    [renderedList],
  );

  useEffect(() => {
    if (!isList || !apiKey || !renderedList.length) return undefined;
    const controller = new AbortController();
    enrichItems(renderedList, apiKey, {
      signal: controller.signal,
      onItem: (merged) => {
        if (!mountedRef.current) return;
        const key = itemKey(merged);
        setMeta((previous) =>
          previous[key] === merged ? previous : { ...previous, [key]: merged },
        );
      },
    }).catch(() => {});
    return () => controller.abort();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [apiKey, isList, renderedKey]);

  // ── Server driven fetchers ────────────────────────────────────────────────

  const fetchTmdbCategory = useCallback(
    async (model, type, startPage, signal) => {
      const path =
        category?.kind === "topRated"
          ? `/${type}/top_rated`
          : `/${type === "tv" ? "trending/tv" : "trending/movie"}/week`;
      // TMDB lists upcoming titles in trending / top rated; drop them and
      // backfill from the following pages so the grid is not left half empty.
      let collected = [];
      let page = startPage;
      for (let step = 0; step < MAX_BACKFILL_PAGES; step += 1) {
        const data = await tmdbFetch(`${path}?page=${page}`, apiKey, { signal });
        collected = dedupeMediaItems([
          ...collected,
          ...releasedOnly(withType(data?.results, type), model),
        ]);
        const totalPages = Math.min(data?.total_pages || 1, 500);
        if (collected.length >= MIN_RELEASED_ITEMS || page >= totalPages) break;
        page += 1;
      }
      return {
        items: collected,
        hasMore: true,
        pager: { kind: "page", value: page, next: page + 1 },
      };
    },
    [apiKey, category?.kind],
  );

  const fetchRecommendations = useCallback(
    async (type, signal) => {
      const sources = getRecommendationSources(history);
      if (!sources.length) return { items: [], hasMore: false, pager: null };
      const groups = await Promise.all(
        sources.map(async (source) => {
          const sourceType = source.media_type === "tv" ? "tv" : "movie";
          try {
            const recommendations = await tmdbFetch(
              `/${sourceType}/${source.id}/recommendations?page=1`,
              apiKey,
              { signal },
            );
            if (recommendations?.results?.length) {
              return withType(recommendations.results, sourceType);
            }
            const similar = await tmdbFetch(
              `/${sourceType}/${source.id}/similar?page=1`,
              apiKey,
              { signal },
            );
            return withType(similar?.results, sourceType);
          } catch (sourceError) {
            if (sourceError?.name === "AbortError") throw sourceError;
            return [];
          }
        }),
      );
      const watchedKeys = new Set(
        (history || []).map((entry) => `${entry.media_type || "movie"}_${entry.id}`),
      );
      const recommended = dedupeMediaItems(groups.flat()).filter(
        (item) =>
          item.media_type === type &&
          !watchedKeys.has(`${item.media_type}_${item.id}`),
      );
      return { items: recommended, hasMore: false, pager: null };
    },
    [apiKey, history],
  );

  const fetchTmdbDiscover = useCallback(
    async (model, type, page, signal) => {
      const data = await fetchDiscover(
        type,
        toTmdbFilters(model, type, page),
        apiKey,
        { signal },
      );
      return {
        items: releasedOnly(withType(data?.results, type), model),
        hasMore: (data?.page || page) < Math.min(data?.total_pages || 1, 500),
        pager: {
          kind: "page",
          value: data?.page || page,
          next: (data?.page || page) + 1,
        },
      };
    },
    [apiKey],
  );

  const fetchCatalog = useCallback(
    async (model, type, cursor, signal, onItem) => {
      const params = toMdblistParams(model, type, {
        limit: CATALOG_PAGE_SIZE,
        cursor,
      });
      const result = await mdblistCall("catalog", params);
      if (!result.ok) {
        const catalogError = new Error(result.error || "MDBList catalog failed");
        catalogError.status = result.status;
        catalogError.retryAfter = result.retryAfter;
        catalogError.catalogLimit = result.catalogLimit;
        throw catalogError;
      }
      const entries = catalogEntries(result.data, type);
      const hydrated = await hydrateItems(entries, apiKey, {
        signal,
        limit: CATALOG_PAGE_SIZE,
        onItem,
      });
      return {
        items: releasedOnly(hydrated, model),
        hasMore: result.data?.pagination?.has_more === true,
        pager: {
          kind: "cursor",
          value: cursor || null,
          next: result.data?.pagination?.next_cursor || null,
        },
      };
    },
    [apiKey],
  );

  const fetchSearch = useCallback(
    async (signal, onItem) => {
      const text = query.trim();
      if (!text) return { items: [], hasMore: false, pager: null };
      const type = mediaType === "tv" ? "tv" : "movie";

      if (applied.backend === "mdblist" && hasKey) {
        const response = await mdblistCall("search", {
          type: type === "tv" ? "show" : "movie",
          query: text,
          year: searchYear ? Number(searchYear) : undefined,
          limit: 60,
        });
        if (!response.ok) {
          const searchError = new Error(response.error || "Search failed");
          searchError.status = response.status;
          throw searchError;
        }
        const entries = (response.data?.search || []).map((row, index) => ({
          id: Number(row?.ids?.tmdbid ?? row?.ids?.tmdb),
          ids: { tmdb: Number(row?.ids?.tmdbid ?? row?.ids?.tmdb) },
          mediatype: row?.type === "show" ? "show" : "movie",
          title: row?.title,
          release_year: Number(row?.year) || null,
          rank: index + 1,
          ratings: null,
        }));
        const hydrated = await hydrateItems(entries, apiKey, {
          signal,
          limit: 60,
          onItem,
        });
        return { items: hydrated, hasMore: false, pager: null };
      }

      const params = new URLSearchParams({ query: text, page: "1" });
      if (searchYear) params.set("year", searchYear);
      const data = await tmdbFetch(
        `/search/${type}?${params.toString()}`,
        apiKey,
        { signal },
      );
      return {
        items: withType(data?.results, type),
        hasMore: (data?.page || 1) < Math.min(data?.total_pages || 1, 500),
        pager: { kind: "page", value: 1, next: 2 },
      };
    },
    [apiKey, applied.backend, hasKey, mediaType, query, searchYear],
  );

  const load = useCallback(
    async ({ append = false, signal }) => {
      if (!apiKey || offline) {
        setLoading(false);
        setLoadingMore(false);
        return;
      }
      const id = ++activeIdRef.current;
      if (append) setLoadingMore(true);
      else setLoading(true);
      setError(null);

      // Items are painted as they resolve instead of after the whole page.
      const buffer = [];
      const onItem = (item, index) => {
        buffer[index] = item;
        if (!mountedRef.current || id !== activeIdRef.current) return;
        const visible = releasedOnly(buffer.filter(Boolean), applied);
        setItems((previous) =>
          append ? dedupeMediaItems([...previous, ...visible]) : visible,
        );
      };

      try {
        const type = mediaType === "tv" ? "tv" : "movie";
        let result;
        if (mode === "search") {
          result = await fetchSearch(signal, onItem);
        } else if (category?.kind === "recommended" && !hasCustomFilters(applied)) {
          result = await fetchRecommendations(type, signal);
        } else if (
          (category?.kind === "trending" || category?.kind === "topRated") &&
          !hasCustomFilters(applied)
        ) {
          result = await fetchTmdbCategory(
            applied,
            type,
            append ? pager.next : 1,
            signal,
          );
        } else if (applied.backend === "mdblist" && hasKey) {
          result = await fetchCatalog(
            applied,
            type,
            append ? pager.next : undefined,
            signal,
            onItem,
          );
        } else {
          result = await fetchTmdbDiscover(
            applied,
            type,
            append ? pager.next : 1,
            signal,
          );
        }

        if (!mountedRef.current || id !== activeIdRef.current) return;
        const nextItems = applyLocalFilters(result.items, applied);
        setItems((previous) =>
          append ? dedupeMediaItems([...previous, ...nextItems]) : nextItems,
        );
        setPager(result.pager || { kind: "none", value: 0, next: null });
        setHasMore(result.hasMore === true);
      } catch (err) {
        if (!mountedRef.current || id !== activeIdRef.current) return;
        if (err?.name !== "AbortError") setError(err);
      } finally {
        // The newest request always clears the spinner, even when it was
        // aborted: a superseded request must never leave the page loading.
        if (mountedRef.current && id === activeIdRef.current) {
          setLoading(false);
          setLoadingMore(false);
        }
      }
    },
    [
      apiKey,
      applied,
      category?.kind,
      fetchCatalog,
      fetchRecommendations,
      fetchSearch,
      fetchTmdbCategory,
      fetchTmdbDiscover,
      hasKey,
      mediaType,
      mode,
      offline,
      pager.next,
    ],
  );

  // Reload whenever the applied query changes (server driven modes only).
  useEffect(() => {
    if (isList) return undefined;
    const controller = new AbortController();
    controllerRef.current = controller;
    setItems([]);
    setPager({ kind: "page", value: 0, next: 1 });
    load({ append: false, signal: controller.signal });
    return () => controller.abort();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [applied, mediaType, mode, isList, searchToken, category?.id, hasKey]);

  // A list pages in memory: any change to the view starts from the first page.
  useEffect(() => {
    if (!isList) return;
    setVisibleCount(LIST_PAGE_SIZE);
  }, [applied, isList, mediaType, mode, query, searchYear]);

  const apply = useCallback((next) => {
    setDraft(next);
    setApplied(next);
  }, []);

  const reset = useCallback(() => {
    const next = initialModel();
    setDraft(next);
    setApplied(next);
  }, [initialModel]);

  const changeMediaType = useCallback(
    (type) => {
      setMediaType(type);
      const next = { ...draft, network: type === "tv" ? draft.network : "" };
      setDraft(next);
      setApplied(next);
    },
    [draft],
  );

  const changeBackend = useCallback(
    (backend) => {
      const next = switchBackend(draft, backend);
      setDraft(next);
      setApplied(next);
    },
    [draft],
  );

  const onPreset = useCallback(
    (preset) => {
      const next = applyPreset(applied, preset, mediaType === "tv" ? "tv" : "movie");
      setDraft(next);
      setApplied(next);
    },
    [applied, mediaType],
  );

  const loadMore = () => {
    if (isList) {
      setVisibleCount((count) => count + LIST_PAGE_SIZE);
      return;
    }
    if (loadingMore || loading || !hasMore || pager.next == null) return;
    controllerRef.current?.abort();
    const controller = new AbortController();
    controllerRef.current = controller;
    load({ append: true, signal: controller.signal });
  };

  const shownItems = isList ? renderedList : items;
  // Age ratings and the IMDb store follow whatever is actually on screen.
  const { ratingsMap, ageLimitSetting } = useRatings(shownItems, apiKey);
  const { ratings: mdblistRatings } = useMdblistRatings(shownItems);
  const shownLoading = isList ? listLoading : loading;
  const shownError = isList ? listError : error;
  const shownHasMore = isList
    ? sortedList.length > visibleCount
    : hasMore && pager.next != null;

  const title = category?.title || t("discover.title");
  const errorText = shownError
    ? shownError.status === 403 && shownError.catalogLimit
      ? t("discover.builder.catalogLimit", { limit: shownError.catalogLimit })
      : shownError.status === 429
        ? t("discover.builder.quotaExhausted")
        : shownError.message || t("discover.error")
    : null;

  const notices = [];
  if (isList && listSource === "public-json") {
    notices.push(t("discover.builder.listKeylessNotice"));
  }
  if (isList && listTruncated) {
    notices.push(t("discover.builder.listTruncated", { count: LIST_MAX_ITEMS }));
  }

  const availableFilters = isList
    ? LIST_FILTER_KEYS
    : mode === "search"
      ? SEARCH_FILTER_KEYS
      : null;

  return (
    <div className="discover-page fade-in">
      <div className="discover-header">
        <button className="btn btn-ghost" onClick={onBack}>
          <BackIcon /> {t("discover.back")}
        </button>
        <div>
          <div className="discover-eyebrow">
            {isList ? t("discover.listEyebrow") : t("discover.eyebrow")}
          </div>
          <h1 className="discover-title">{title}</h1>
          <div className="discover-subtitle">
            {isList
              ? t("discover.listSubtitle")
              : t(
                  mediaType === "tv"
                    ? "discover.seriesSubtitle"
                    : "discover.movieSubtitle",
                )}
          </div>
        </div>
      </div>

      {!offline && apiKey && (
        <DiscoverBuilder
          mediaType={mediaType}
          onMediaTypeChange={
            canSwitchType || mediaTypeOptions ? changeMediaType : undefined
          }
          mediaTypeOptions={mediaTypeOptions}
          mode={mode}
          onModeChange={setMode}
          model={draft}
          onChange={setDraft}
          onApply={apply}
          onReset={reset}
          canReset={Boolean(category?.filters)}
          genres={genres}
          apiKey={apiKey}
          hasMdblistKey={hasKey}
          backend={draft.backend}
          onBackendChange={changeBackend}
          showBackendSwitch={!isList}
          availableFilters={availableFilters}
          filterLabels={isList ? { rating: "discover.sorts.imdbrating" } : null}
          ratingHint={isList ? "discover.builder.imdbRatingHint" : null}
          sortOptions={sortOptions}
          sortHint={
            isList && listSource === "public-json"
              ? t("discover.builder.sortNeedsKey")
              : null
          }
          presets={isList ? [] : presets}
          onPreset={onPreset}
          query={query}
          onQueryChange={setQuery}
          searchYear={searchYear}
          onSearchYearChange={setSearchYear}
          onSearchSubmit={() => setSearchToken((token) => token + 1)}
          loading={shownLoading}
        />
      )}

      {notices.map((notice) => (
        <div className="discover-state discover-state--info" key={notice}>
          {notice}
        </div>
      ))}

      {errorText && (
        <div className="discover-state discover-state--error">
          <span>{errorText}</span>
          <button
            className="btn btn-secondary"
            onClick={() => {
              if (isList) {
                setListLoading(true);
                setListError(null);
                fetchListEntries(category?.row?.list, {
                  maxItems: LIST_MAX_ITEMS,
                  releasedTo,
                }).then((result) => {
                  if (result.ok) {
                    rememberListRatings(result.entries);
                    setListEntries(result.entries);
                    setListSource(result.source);
                    setListTruncated(result.truncated);
                    setListError(null);
                  } else {
                    setListError(
                      Object.assign(new Error(result.error || "List unavailable"), {
                        status: result.status,
                      }),
                    );
                  }
                  setListLoading(false);
                });
                return;
              }
              const controller = new AbortController();
              controllerRef.current = controller;
              load({ append: false, signal: controller.signal });
            }}
          >
            {t("discover.retry")}
          </button>
        </div>
      )}

      {shownLoading && shownItems.length === 0 ? (
        <div className="loader">
          <div className="spinner" />
        </div>
      ) : !apiKey || offline ? (
        <div className="discover-state">
          <span>{t(offline ? "discover.offline" : "discover.apiKeyRequired")}</span>
        </div>
      ) : shownItems.length === 0 ? (
        <div className="discover-state">
          <span>
            {mode === "search" && !query.trim()
              ? t("discover.builder.searchPrompt")
              : t("discover.noResults")}
          </span>
        </div>
      ) : (
        <>
          <div className="discover-results-meta">
            <span>{t("discover.results", { count: shownItems.length })}</span>
            {isList && (
              <span>
                {t("discover.listTotal", { count: sortedList.length })}
              </span>
            )}
            {shownLoading && <span>{t("discover.loadingMore")}</span>}
            {applied.backend === "mdblist" && !isList && (
              <span>{t("discover.builder.mdblistSource")}</span>
            )}
          </div>
          <div className="cards-grid discover-grid">
            {shownItems.map((item) => {
              const key = `${item.media_type === "tv" ? "tv" : "movie"}_${item.id}`;
              const rating = getRatingForItem(item, ratingsMap);
              const imdb =
                item._ratings?.imdb?.value ??
                mdblistRatings[key]?.imdb?.value ??
                null;
              return (
                <MediaCard
                  key={key}
                  item={item}
                  onClick={() => onSelect(item)}
                  progress={0}
                  watched={watched}
                  onMarkWatched={onMarkWatched}
                  onMarkUnwatched={onMarkUnwatched}
                  ageRating={rating.cert}
                  restricted={isRestricted(rating.minAge, ageLimitSetting)}
                  imdbRating={imdb}
                />
              );
            })}
          </div>
          <div className="discover-pagination">
            {shownHasMore ? (
              <button
                className="btn btn-primary"
                onClick={loadMore}
                disabled={!isList && loadingMore}
              >
                {!isList && loadingMore
                  ? t("discover.loadingMore")
                  : t("discover.loadMore")}
                {!(!isList && loadingMore) && <ChevronRightIcon size={16} />}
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
