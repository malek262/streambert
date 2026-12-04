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
  listSortOptions,
  sortOptionsFor,
  switchBackend,
  toListSort,
  toMdblistParams,
  toTmdbFilters,
} from "../utils/discoveryModel.mjs";
import { sortItems } from "../utils/mediaSort.mjs";
import {
  fetchListItems,
  getMdblistKey,
  hydrateItems,
  isUnreleased,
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
// Sorting a keyless list needs TMDB data for the whole window, so the window
// is hydrated once and then paginated locally.
const PUBLIC_SORT_WINDOW = 120;

const withType = (items, mediaType) =>
  (items || []).map((item) => ({ ...item, media_type: mediaType }));

const releasedOnly = (items, model) =>
  model.releasedOnly ? items.filter((item) => !isUnreleased(item)) : items;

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
    isList ||
    category?.kind === "topRated" ||
    category?.kind === "recommended" ||
    (category?.kind === "discover" && !category?.id);

  const [mediaType, setMediaType] = useState(
    category?.mediaType === "tv" ? "tv" : "movie",
  );
  const [mode, setMode] = useState("browse");
  const initialModel = useCallback(
    () =>
      category?.filters
        ? fromTmdbFilters(category.filters)
        : createModel({ backend: isList ? "mdblist" : "tmdb", sort: isList ? "rank" : "popularity" }),
    [category?.filters, isList],
  );
  const [draft, setDraft] = useState(initialModel);
  const [applied, setApplied] = useState(draft);
  const [items, setItems] = useState([]);
  const [pager, setPager] = useState({ kind: "page", value: 0, next: 1 });
  const [hasMore, setHasMore] = useState(false);
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [error, setError] = useState(null);
  const [hasKey, setHasKey] = useState(false);
  const [listSource, setListSource] = useState(null); // "api" | "public-json"
  const [listNotice, setListNotice] = useState(null);
  const [mdblistGenres, setMdblistGenres] = useState([]);
  const [query, setQuery] = useState("");
  const [searchYear, setSearchYear] = useState("");
  const [searchToken, setSearchToken] = useState(0);

  const activeIdRef = useRef(0);
  const controllerRef = useRef(null);
  const mountedRef = useRef(true);
  const listCacheRef = useRef(null);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  const { ratingsMap, ageLimitSetting } = useRatings(items, apiKey);
  const { ratings: mdblistRatings } = useMdblistRatings(items);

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

  const genres = useMemo(() => {
    if (applied.backend === "mdblist") return mdblistGenres;
    return mediaType === "tv" ? TV_GENRES : MOVIE_GENRES;
  }, [applied.backend, mdblistGenres, mediaType]);

  const presets = useMemo(
    () => getPresets(applied.backend, mediaType),
    [applied.backend, mediaType],
  );

  // A keyless list cannot be sorted by the server, so only the sorts the
  // renderer can compute are offered.
  const clientOnlySorts = isList && (!hasKey || listSource === "public-json");
  const sortOptions = useMemo(
    () =>
      isList
        ? listSortOptions({ clientOnly: clientOnlySorts })
        : sortOptionsFor(draft.backend, mediaType),
    [clientOnlySorts, draft.backend, isList, mediaType],
  );

  // Keep the selected sort valid for the current mode / source.
  useEffect(() => {
    if (sortOptions.some((option) => option.key === draft.sort)) return;
    const fallback = sortOptions[0]?.key || "popularity";
    setDraft((current) => ({ ...current, sort: fallback }));
    setApplied((current) => ({ ...current, sort: fallback }));
  }, [draft.sort, sortOptions]);

  // ── Fetchers ───────────────────────────────────────────────────────────────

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
      const items = dedupeMediaItems(groups.flat()).filter(
        (item) =>
          item.media_type === type &&
          !watchedKeys.has(`${item.media_type}_${item.id}`),
      );
      return { items, hasMore: false, pager: null };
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

  const fetchList = useCallback(
    async (model, offset, signal, onItem) => {
      const row = category?.row;
      const cacheKey = JSON.stringify(row?.list || {});
      const { sort, order, client } = toListSort(model);
      const wanted =
        category?.mediaType === "mixed"
          ? null
          : mediaType === "tv"
            ? "show"
            : "movie";

      const cached = listCacheRef.current;
      const reusePublic = offset > 0 && cached?.key === cacheKey && cached.source === "public-json";

      let source = null;
      if (reusePublic) {
        source = { ok: true, items: cached.entries, source: "public-json", hasMore: false };
      } else {
        source = await fetchListItems(row?.list, {
          limit: LIST_PAGE_SIZE,
          offset,
          sort: sort === "rank" ? undefined : sort,
          order,
        });
        if (!source.ok) {
          const listError = new Error(source.error || "List unavailable");
          listError.status = source.status;
          throw listError;
        }
        listCacheRef.current = {
          key: cacheKey,
          source: source.source,
          entries: source.source === "public-json" ? source.items : null,
          hydrated: null,
          sortKey: null,
        };
      }

      rememberListRatings(source.items);
      setListSource(source.source);

      const allEntries = source.items || [];
      const entries = wanted
        ? allEntries.filter((entry) => entry.mediatype === wanted)
        : allEntries;

      if (source.source === "public-json") {
        const cache = listCacheRef.current;
        if (client === "rank") {
          const slice = entries.slice(offset, offset + LIST_PAGE_SIZE);
          const hydrated = await hydrateItems(slice, apiKey, {
            signal,
            limit: LIST_PAGE_SIZE,
            onItem,
          });
          return {
            items: releasedOnly(hydrated, model),
            hasMore: offset + LIST_PAGE_SIZE < entries.length,
            pager: { kind: "offset", value: offset, next: offset + LIST_PAGE_SIZE },
          };
        }
        // The server cannot sort a keyless list: hydrate a window once and
        // sort it here, so the chosen order is really applied.
        const sortKey = `${client}:${order}`;
        if (!cache.hydrated || cache.sortKey !== sortKey) {
          cache.hydrated = await hydrateItems(entries, apiKey, {
            signal,
            limit: PUBLIC_SORT_WINDOW,
          });
          cache.sortKey = sortKey;
        }
        const sorted = sortItems(cache.hydrated, client, order);
        const slice = sorted.slice(offset, offset + LIST_PAGE_SIZE);
        return {
          items: releasedOnly(slice, model),
          hasMore: offset + LIST_PAGE_SIZE < sorted.length,
          pager: { kind: "offset", value: offset, next: offset + LIST_PAGE_SIZE },
          truncated: entries.length > PUBLIC_SORT_WINDOW,
        };
      }

      const hydrated = await hydrateItems(entries, apiKey, {
        signal,
        limit: LIST_PAGE_SIZE,
        onItem,
      });
      return {
        items: releasedOnly(hydrated, model),
        hasMore: source.hasMore,
        pager: { kind: "offset", value: offset, next: offset + LIST_PAGE_SIZE },
      };
    },
    [apiKey, category?.mediaType, category?.row, mediaType],
  );

  const fetchSearch = useCallback(
    async (signal, onItem) => {
      const text = query.trim();
      if (!text) return { items: [], hasMore: false, pager: null };

      if (applied.backend === "mdblist" && hasKey) {
        const response = await mdblistCall("search", {
          type: mediaType === "tv" ? "show" : "movie",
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
        return {
          items: releasedOnly(hydrated, applied),
          hasMore: false,
          pager: null,
        };
      }

      const params = new URLSearchParams({ query: text, page: "1" });
      if (searchYear) params.set("year", searchYear);
      const data = await tmdbFetch(
        `/search/${mediaType}?${params.toString()}`,
        apiKey,
        { signal },
      );
      return {
        items: releasedOnly(withType(data?.results, mediaType), applied),
        hasMore: (data?.page || 1) < Math.min(data?.total_pages || 1, 500),
        pager: { kind: "page", value: 1, next: 2 },
      };
    },
    [apiKey, applied, hasKey, mediaType, query, searchYear],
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
        let result;
        if (mode === "search") {
          result = await fetchSearch(signal, onItem);
        } else if (isList) {
          result = await fetchList(applied, append ? pager.next : 0, signal, onItem);
        } else if (category?.kind === "recommended" && !hasCustomFilters(applied)) {
          result = await fetchRecommendations(mediaType, signal);
        } else if (
          (category?.kind === "trending" || category?.kind === "topRated") &&
          !hasCustomFilters(applied)
        ) {
          result = await fetchTmdbCategory(
            applied,
            mediaType,
            append ? pager.next : 1,
            signal,
          );
        } else if (applied.backend === "mdblist" && hasKey) {
          result = await fetchCatalog(
            applied,
            mediaType,
            append ? pager.next : undefined,
            signal,
            onItem,
          );
        } else {
          result = await fetchTmdbDiscover(
            applied,
            mediaType,
            append ? pager.next : 1,
            signal,
          );
        }

        if (!mountedRef.current || id !== activeIdRef.current) return;
        setItems((previous) =>
          append
            ? dedupeMediaItems([...previous, ...result.items])
            : result.items,
        );
        setPager(result.pager || { kind: "none", value: 0, next: null });
        setHasMore(result.hasMore === true);
        setListNotice(
          result.truncated
            ? t("discover.builder.sortWindow", { count: PUBLIC_SORT_WINDOW })
            : null,
        );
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
      fetchList,
      fetchRecommendations,
      fetchSearch,
      fetchTmdbCategory,
      fetchTmdbDiscover,
      hasKey,
      isList,
      mediaType,
      mode,
      offline,
      pager.next,
    ],
  );

  // Reload whenever the applied query changes.
  useEffect(() => {
    const controller = new AbortController();
    controllerRef.current = controller;
    setItems([]);
    setPager({ kind: "page", value: 0, next: 1 });
    load({ append: false, signal: controller.signal });
    return () => controller.abort();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [applied, mediaType, mode, isList, searchToken, category?.id, hasKey]);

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
      const next = applyPreset(applied, preset, mediaType);
      setDraft(next);
      setApplied(next);
    },
    [applied, mediaType],
  );

  const loadMore = () => {
    if (loadingMore || loading || !hasMore || pager.next == null) return;
    controllerRef.current?.abort();
    const controller = new AbortController();
    controllerRef.current = controller;
    load({ append: true, signal: controller.signal });
  };

  const title = category?.title || t("discover.title");
  const errorText = error
    ? error.status === 403 && error.catalogLimit
      ? t("discover.builder.catalogLimit", { limit: error.catalogLimit })
      : error.status === 429
        ? t("discover.builder.quotaExhausted")
        : error.message || t("discover.error")
    : null;

  const notice = isList && !hasKey ? t("discover.builder.listKeylessNotice") : null;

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
          onMediaTypeChange={canSwitchType ? changeMediaType : undefined}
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
          availableFilters={isList ? LIST_FILTER_KEYS : null}
          sortOptions={sortOptions}
          sortHint={clientOnlySorts ? t("discover.builder.sortNeedsKey") : null}
          presets={isList ? [] : presets}
          onPreset={onPreset}
          query={query}
          onQueryChange={setQuery}
          searchYear={searchYear}
          onSearchYearChange={setSearchYear}
          onSearchSubmit={() => setSearchToken((token) => token + 1)}
          loading={loading}
        />
      )}

      {(notice || listNotice) && (
        <div className="discover-state discover-state--info">
          {listNotice || notice}
        </div>
      )}

      {errorText && (
        <div className="discover-state discover-state--error">
          <span>{errorText}</span>
          <button
            className="btn btn-secondary"
            onClick={() => {
              const controller = new AbortController();
              controllerRef.current = controller;
              load({ append: false, signal: controller.signal });
            }}
          >
            {t("discover.retry")}
          </button>
        </div>
      )}

      {loading && items.length === 0 ? (
        <div className="loader">
          <div className="spinner" />
        </div>
      ) : !apiKey || offline ? (
        <div className="discover-state">
          <span>{t(offline ? "discover.offline" : "discover.apiKeyRequired")}</span>
        </div>
      ) : items.length === 0 ? (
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
            <span>{t("discover.results", { count: items.length })}</span>
            {loading && <span>{t("discover.loadingMore")}</span>}
            {applied.backend === "mdblist" && !isList && (
              <span>{t("discover.builder.mdblistSource")}</span>
            )}
          </div>
          <div className="cards-grid discover-grid">
            {items.map((item) => {
              const key = `${item.media_type === "tv" ? "tv" : "movie"}_${item.id}`;
              const rating = getRatingForItem(item, ratingsMap);
              const imdb = mdblistRatings[key]?.imdb?.value ?? null;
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
            {hasMore && pager.next != null ? (
              <button
                className="btn btn-primary"
                onClick={loadMore}
                disabled={loadingMore}
              >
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
