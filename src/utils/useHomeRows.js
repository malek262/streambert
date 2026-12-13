// ── Home row data ────────────────────────────────────────────────────────────
// One loader per row kind. Every row hides unreleased titles, hides what the
// user already watched, and keeps fetching pages until the shelf can be
// filled, so a shelf never shows a half-empty second row.

import { useEffect, useMemo, useRef, useState } from "react";
import { fetchDiscover, tmdbFetch } from "./api";
import { imdbCall, resolveImdbItems } from "./imdbClient";
import { storage } from "./storage";
import { dedupeMediaItems } from "./discovery.mjs";
import { localDate } from "./dates.mjs";
import { progressKeyOf } from "./historyGroup.mjs";
import { filterRowItems } from "./watchedFilter.mjs";
import { logger } from "./logger";
import {
  buildTasteProfile,
  rankRecommendations,
} from "./recommendation.mjs";
import {
  enrichItems,
  entryMediaType,
  fetchListEntries,
  isUnreleased,
  itemsFromEntries,
  rememberListRatings,
} from "./mdblist";

const MAX_PAGES = 3;

// Backoff between automatic retries of a failed row.
const RETRY_DELAYS = [1200, 3500, 8000];

// Last successful payload per row, so a temporary outage never empties a shelf.
const ROW_CACHE_KEY = "homeRowCache";
const ROW_CACHE_TTL = 6 * 60 * 60 * 1000;
const ROW_CACHE_MAX = 40;

function readRowCacheStore() {
  const store = storage.get(ROW_CACHE_KEY);
  return store && typeof store === "object" ? store : {};
}

function readRowCache(rowId) {
  if (!rowId) return [];
  const entry = readRowCacheStore()[rowId];
  if (!entry || !Array.isArray(entry.items)) return [];
  if (Date.now() - (entry.ts || 0) > ROW_CACHE_TTL) return [];
  return entry.items;
}

// Only what a card renders: the full TMDB payloads of every row would eat a
// large share of the 5 MB quota.
const slimItem = (item) => ({
  id: item.id,
  media_type: item.media_type,
  title: item.title,
  name: item.name,
  poster_path: item.poster_path,
  backdrop_path: item.backdrop_path,
  vote_average: item.vote_average,
  popularity: item.popularity,
  release_date: item.release_date,
  first_air_date: item.first_air_date,
  overview: item.overview,
  genre_ids: item.genre_ids,
  original_language: item.original_language,
  _reason: item._reason || null,
});

function writeRowCache(rowId, items) {
  if (!rowId || !Array.isArray(items) || !items.length) return;
  const store = readRowCacheStore();
  store[rowId] = { items: items.slice(0, 20).map(slimItem), ts: Date.now() };
  const keys = Object.keys(store);
  if (keys.length > ROW_CACHE_MAX) {
    keys
      .sort((a, b) => (store[a].ts || 0) - (store[b].ts || 0))
      .slice(0, keys.length - ROW_CACHE_MAX)
      .forEach((key) => delete store[key]);
  }
  storage.set(ROW_CACHE_KEY, store);
}

const withType = (items, mediaType) =>
  (items || []).map((item) => ({ ...item, media_type: mediaType }));

/** Fetch pages until `needed` released items are collected. */
async function fetchReleased(fetchPage, needed, signal, maxPages = MAX_PAGES, start = 1, onNext) {
  let collected = [];
  for (let page = start; page < start + maxPages; page += 1) {
    const data = await fetchPage(page, signal);
    const results = (data?.results || []).filter((item) => !isUnreleased(item));
    collected = dedupeMediaItems([...collected, ...results]);
    const totalPages = Math.min(data?.total_pages || 1, 500);
    onNext?.(page < totalPages ? page + 1 : null);
    if (collected.length >= needed || page >= totalPages) break;
  }
  return collected;
}

const SEED_COUNT = 8;
const MIN_ENGAGEMENT = 15; // percent watched before a title counts as a signal

const mediaKeyOfRow = (item) => `${item.media_type || "movie"}_${item.id}`;

/**
 * Seeds for the recommendation shelf: the most recent distinct titles.
 *
 * A title that was only opened is a weak signal, so titles the user actually
 * watched into (or finished) are preferred; the unfiltered list is used only
 * when nothing has been watched far enough yet, so the shelf is never empty for
 * a new user.
 */
export function recentSources(
  history,
  { count = SEED_COUNT, progress = {}, watched = {} } = {},
) {
  const cutoff = Date.now() - 30 * 24 * 60 * 60 * 1000;
  const rows = [...(history || [])]
    .filter((item) => item?.id && (!item.watchedAt || item.watchedAt > cutoff))
    .sort((a, b) => (b.watchedAt || 0) - (a.watchedAt || 0));

  const pick = (list) => {
    const out = [];
    const seen = new Set();
    for (const item of list) {
      const key = mediaKeyOfRow(item);
      if (seen.has(key)) continue;
      seen.add(key);
      out.push(item);
      if (out.length >= count) break;
    }
    return out;
  };

  const engaged = rows.filter((item) => {
    const key = progressKeyOf(item);
    return (progress[key] || 0) >= MIN_ENGAGEMENT || !!watched[key];
  });

  const strong = pick(engaged);
  return strong.length ? strong : pick(rows);
}

/** Engagement weight of a seed, used to rank its candidates. */
function seedWeightOf(source, { progress = {}, watched = {} }) {
  const key = progressKeyOf(source);
  if (watched[key]) return 1;
  return Math.min(1, 0.35 + (0.65 * (progress[key] || 0)) / 100);
}

async function loadRecommended({ needed, apiKey, history, progress, watched, signal, excludeKeys, page = 1, onNext }) {
  const sources = recentSources(history, { progress, watched });
  if (!sources.length) return [];

  const groups = await Promise.all(
    sources.map(async (source) => {
      const type = source.media_type === "tv" ? "tv" : "movie";
      try {
        const recommendations = await tmdbFetch(
          `/${type}/${source.id}/recommendations?page=${page}`,
          apiKey,
          { signal },
        );
        let items = withType(recommendations?.results, type);
        // `similar` fills the gap when TMDB has no recommendation list.
        if (page < recommendations?.total_pages) onNext?.(page + 1);
        if (page === 1 && items.length < 6) {
          const similar = await tmdbFetch(`/${type}/${source.id}/similar`, apiKey, {
            signal,
          }).catch((error) => {
            if (error?.name === "AbortError") throw error;
            return null;
          });
          items = dedupeMediaItems([...items, ...withType(similar?.results, type)]);
        }
        return { seed: { ...source, weight: seedWeightOf(source, { progress, watched }) }, items };
      } catch (error) {
        if (error?.name === "AbortError") throw error;
        return { seed: source, items: [], error };
      }
    }),
  );

  if (groups.every(group => group.error)) throw groups[0].error;
  const profile = buildTasteProfile(history, { progress });
  const ranked = rankRecommendations({
    groups,
    profile,
    excludeKeys,
    limit: Math.max(needed + 6, 24),
  });

  return ranked
    .filter((entry) => !isUnreleased(entry.item))
    .map((entry) => ({
      ...entry.item,
      _reason: entry.reason,
      _score: entry.score,
    }));
}

/** Stop a row that was aborted while an uncancellable request was running. */
function abortIfCancelled(signal) {
  if (!signal?.aborted) return;
  const error = new Error("Aborted");
  error.name = "AbortError";
  throw error;
}

export async function loadRow(
  row,
  {
    needed,
    apiKey,
    history,
    progress,
    watched,
    signal,
    rowFilterSets,
    page = 1,
    onNext,
  },
) {
  const excludeKeys = new Set([
    ...(rowFilterSets?.watchedKeys || []),
    ...(rowFilterSets?.historyKeys || []),
    ...(rowFilterSets?.hiddenKeys || []),
  ]);

  switch (row.kind) {
    case "imdbchart":
    case "imdblist":
    case "imdbsearch": {
      // IMDb rows resolve in two steps: IMDb answers with its own ids, then
      // each id is mapped to a TMDB item (cached, a few at a time). A row that
      // cannot be built throws, so the shelf shows its error state and the
      // automatic retry can try again.
      const wanted =
        row.mediaType === "tv" ? "tv" : row.mediaType === "movie" ? "movie" : null;
      const first = Math.min(250, Math.max(needed + 10, 40));

      const data =
        row.kind === "imdbchart"
          ? await imdbCall("chart", { chartType: row.chartType, first })
          : row.kind === "imdblist"
            ? await imdbCall("list", { listId: row.listId, first: Math.min(100, first) })
            : await imdbCall("search", { term: row.term, first: Math.min(50, first) });

      if (!data?.items?.length) throw new Error("IMDb row unavailable");
      abortIfCancelled(signal);

      const items = await resolveImdbItems(data.items, apiKey, { limit: needed + 12 });
      abortIfCancelled(signal);

      return items.filter(
        (item) =>
          !isUnreleased(item) && (!wanted || item.media_type === wanted),
      );
    }

    case "discover": {
      const type = row.mediaType === "tv" ? "tv" : "movie";
      const items = await fetchReleased(
        (page, abort) =>
          fetchDiscover(
            type,
            { ...row.filters, releasedOnly: true, page },
            apiKey,
            { signal: abort },
          ).then((data) => ({ ...data, results: withType(data?.results, type) })),
        needed,
        signal,
      );
      return items;
    }

    case "mdblist": {
      // One request for the whole shelf: the payload already carries posters,
      // titles, genres and ratings. TMDB only fills what it cannot provide
      // (artwork for the keyless JSON, titles in the metadata language) and
      // those lookups are cached for a week.
      const today = localDate();
      const result = await fetchListEntries(row.list, {
        maxItems: Math.max(needed * 3, 60),
        releasedTo: today,
        signal,
      });
      if (!result.ok) throw new Error(result.error || "List unavailable");
      rememberListRatings(result.entries);
      const wanted =
        row.mediaType === "tv"
          ? "show"
          : row.mediaType === "movie"
            ? "movie"
            : null;
      const entries = wanted
        ? result.entries.filter((entry) => entryMediaType(entry) === wanted)
        : result.entries;
      const built = itemsFromEntries(entries).slice(0, needed + 12);
      const enriched = await enrichItems(built, apiKey, { signal });
      return enriched.filter((item) => !isUnreleased(item));
    }

    default:
      break;
  }

  switch (row.id) {
    case "trendingMovies":
      return fetchReleased(
        (page, abort) =>
          tmdbFetch(`/trending/movie/week?page=${page}`, apiKey, { signal: abort }).then(
            (data) => ({ ...data, results: withType(data?.results, "movie") }),
          ),
        needed,
        signal,
        MAX_PAGES, page, onNext,
      );

    case "trendingTV":
      return fetchReleased(
        (page, abort) =>
          tmdbFetch(`/trending/tv/week?page=${page}`, apiKey, { signal: abort }).then(
            (data) => ({ ...data, results: withType(data?.results, "tv") }),
          ),
        needed,
        signal,
        MAX_PAGES, page, onNext,
      );

    case "topRated": {
      // Read an equal page window on both sides so neither skips titles.
      const count = onNext ? Infinity : Math.ceil(needed / 2) + 2;
      const next = (cursor) => { if (cursor === page + 2) onNext?.(cursor); };
      const [movies, shows] = await Promise.all([
        fetchReleased(
          (page, abort) =>
            tmdbFetch(`/movie/top_rated?page=${page}`, apiKey, { signal: abort }).then(
              (data) => ({ ...data, results: withType(data?.results, "movie") }),
            ),
          count,
          signal,
          onNext ? 2 : MAX_PAGES, page, next,
        ),
        fetchReleased(
          (page, abort) =>
            tmdbFetch(`/tv/top_rated?page=${page}`, apiKey, { signal: abort }).then(
              (data) => ({ ...data, results: withType(data?.results, "tv") }),
            ),
          count,
          signal,
          onNext ? 2 : MAX_PAGES, page, next,
        ),
      ]);
      const merged = [];
      const max = Math.max(movies.length, shows.length);
      for (let index = 0; index < max; index += 1) {
        if (movies[index]) merged.push(movies[index]);
        if (shows[index]) merged.push(shows[index]);
      }
      return merged;
    }

    case "top10": {
      // "Today" is TMDB's daily trend, but a trend list alone is mostly noise:
      // titles with no votes, low scores and people all rank high. The row
      // keeps the trend order and only admits films and series that are
      // actually rated well enough to deserve a numbered slot.
      const MIN_SCORE = 6;
      const MIN_VOTES = 150;
      const items = await fetchReleased(
        (page, abort) =>
          tmdbFetch(`/trending/all/day?page=${page}`, apiKey, { signal: abort }).then(
            (data) => ({
              ...data,
              results: (data?.results || []).filter(
                (item) =>
                  (item.media_type === "movie" || item.media_type === "tv") &&
                  Number(item.vote_average) >= MIN_SCORE &&
                  Number(item.vote_count) >= MIN_VOTES,
              ),
            }),
          ),
        24,
        signal,
        // The quality floor rejects most of a trend page, so the pool has to
        // go deeper than the default three pages to yield ten titles.
        8,
      );
      // More than ten: the shelf drops watched and hidden titles afterwards,
      // and the row still has to show ten.
      return items.slice(0, 24);
    }

    case "recommended":
      return loadRecommended({
        page,
        onNext,
        needed,
        apiKey,
        history,
        progress,
        watched,
        signal,
        excludeKeys,
      });

    default:
      return [];
  }
}

/**
 * @param {object} row       row definition from homeLayout
 * @param {object} options   { needed, apiKey, offline, history, progress, watched,
 *                             enabled, rowFilterSets, hideWatchedMode }
 * @returns {{items: Array, loading: boolean, error: Error|null, reload: Function}}
 */
export function useHomeRow(
  row,
  {
    needed,
    apiKey,
    offline,
    history,
    progress = {},
    watched = {},
    enabled = true,
    rowFilterSets = null,
    hideWatchedMode = "watched",
  },
) {
  const [state, setState] = useState(() => ({
    items: row?.id === "recommended" ? [] : readRowCache(row?.id),
    loading: true,
    error: null,
  }));
  const [reloadToken, setReloadToken] = useState(0);
  useEffect(() => {
    if (!enabled || offline || !["top10", "trendingMovies", "trendingTV"].includes(row?.id)) return;
    const timer = setInterval(() => {
      if (!document.hidden) setReloadToken(token => token + 1);
    }, 30 * 60 * 1000);
    return () => clearInterval(timer);
  }, [enabled, offline, row?.id]);
  const runRef = useRef(0);

  // Only the recommendation shelf reads the watch history, and it refetches
  // when its seeds change — not merely when the history grows.
  const historySignal =
    row?.id === "recommended"
      ? recentSources(history, { progress, watched })
          .map(mediaKeyOfRow)
          .join(",")
      : "";
  // A resize must not abort and refetch every row: the shelf only needs more
  // items when it grows, and that is debounced.
  const [stableNeeded, setStableNeeded] = useState(needed);
  useEffect(() => {
    if (needed <= stableNeeded) return undefined;
    const timer = setTimeout(() => setStableNeeded(needed), 400);
    return () => clearTimeout(timer);
  }, [needed, stableNeeded]);

  // `enabled` belongs in the signature: a lazily mounted row flips it from
  // false to true when it scrolls into view, and without it the effect never
  // re-ran, so every row below the fold stayed empty and collapsed the page.
  const signature = `${row?.id}|${stableNeeded}|${apiKey ? "key" : "nokey"}|${
    offline ? "off" : "on"
  }|${enabled ? "on" : "off"}|${historySignal}|${reloadToken}`;

  useEffect(() => {
    if (!enabled || !row || !apiKey || offline) {
      setState({ items: [], loading: false, error: null });
      return undefined;
    }
    const run = ++runRef.current;
    const controller = new AbortController();
    setState((previous) => ({ ...previous, loading: true, error: null }));

    // A row that fails is retried on its own before the user ever sees an
    // error: transient TMDB / MDBList failures are the common case.
    const attempt = async () => {
      for (let tryIndex = 0; tryIndex <= RETRY_DELAYS.length; tryIndex += 1) {
        try {
          const items = await loadRow(row, {
            // Headroom: titles the user already watched are dropped at render
            // time, so a shelf must fetch a few more than it can show.
            needed: Math.ceil(stableNeeded * 1.5) + 8,
            apiKey,
            history,
            progress,
            watched,
            signal: controller.signal,
            rowFilterSets,
            hideWatchedMode,
          });
          if (run !== runRef.current) return;
          if (row.id !== "recommended") writeRowCache(row.id, items);
          setState({ items, loading: false, error: null });
          return;
        } catch (error) {
          if (run !== runRef.current) return;
          if (error?.name === "AbortError") return;
          const lastTry = tryIndex === RETRY_DELAYS.length;
          logger.warn("home row failed", {
            row: row?.id,
            attempt: tryIndex + 1,
            message: String(error?.message || error),
          });
          if (!lastTry) {
            await new Promise((resolve) =>
              setTimeout(resolve, RETRY_DELAYS[tryIndex]),
            );
            if (run !== runRef.current || controller.signal.aborted) return;
            continue;
          }
          // Out of retries: keep the last known good items on screen (if any)
          // and let the row show its error state with a manual retry.
          setState({
            items: row.id === "recommended" ? [] : readRowCache(row.id),
            loading: false,
            error,
          });
          return;
        }
      }
    };

    attempt();
    return () => controller.abort();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [signature]);

  const reload = () => setReloadToken((token) => token + 1);

  // Watched / started titles are filtered at render time, so marking something
  // watched removes it from the rows immediately without refetching them.
  const items = useMemo(
    () =>
      filterRowItems(
        state.items,
        rowFilterSets,
        // The recommendation row always drops anything already played; the
        // other rows follow the "hide watched" setting.
        row?.id === "recommended" ? "started" : hideWatchedMode,
      ),
    [state.items, rowFilterSets, hideWatchedMode, row?.id],
  );

  return { ...state, items, reload };
}
