// ── Home row data ────────────────────────────────────────────────────────────
// One loader per row kind. Every row hides unreleased titles, hides what the
// user already watched, and keeps fetching pages until the shelf can be
// filled, so a shelf never shows a half-empty second row.

import { useEffect, useMemo, useRef, useState } from "react";
import { fetchDiscover, tmdbFetch } from "./api";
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

const withType = (items, mediaType) =>
  (items || []).map((item) => ({ ...item, media_type: mediaType }));

/** Fetch pages until `needed` released items are collected. */
async function fetchReleased(fetchPage, needed, signal) {
  let collected = [];
  for (let page = 1; page <= MAX_PAGES; page += 1) {
    const data = await fetchPage(page, signal);
    const results = (data?.results || []).filter((item) => !isUnreleased(item));
    collected = dedupeMediaItems([...collected, ...results]);
    const totalPages = Math.min(data?.total_pages || 1, 500);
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

async function loadRecommended({ needed, apiKey, history, progress, watched, signal, excludeKeys }) {
  const sources = recentSources(history, { progress, watched });
  if (!sources.length) return [];

  const groups = await Promise.all(
    sources.map(async (source) => {
      const type = source.media_type === "tv" ? "tv" : "movie";
      try {
        const recommendations = await tmdbFetch(
          `/${type}/${source.id}/recommendations`,
          apiKey,
          { signal },
        );
        let items = withType(recommendations?.results, type);
        // `similar` fills the gap when TMDB has no recommendation list.
        if (items.length < 6) {
          const similar = await tmdbFetch(`/${type}/${source.id}/similar`, apiKey, {
            signal,
          });
          items = dedupeMediaItems([...items, ...withType(similar?.results, type)]);
        }
        return { seed: { ...source, weight: seedWeightOf(source, { progress, watched }) }, items };
      } catch (error) {
        if (error?.name === "AbortError") throw error;
        return { seed: source, items: [] };
      }
    }),
  );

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

async function loadRow(
  row,
  {
    needed,
    apiKey,
    history,
    progress,
    watched,
    signal,
    rowFilterSets,
    hideWatchedMode,
  },
) {
  const excludeKeys = new Set([
    ...(rowFilterSets?.watchedKeys || []),
    ...(rowFilterSets?.historyKeys || []),
    ...(rowFilterSets?.hiddenKeys || []),
  ]);

  switch (row.kind) {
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
      );

    case "trendingTV":
      return fetchReleased(
        (page, abort) =>
          tmdbFetch(`/trending/tv/week?page=${page}`, apiKey, { signal: abort }).then(
            (data) => ({ ...data, results: withType(data?.results, "tv") }),
          ),
        needed,
        signal,
      );

    case "topRated": {
      const [movies, shows] = await Promise.all([
        fetchReleased(
          (page, abort) =>
            tmdbFetch(`/movie/top_rated?page=${page}`, apiKey, { signal: abort }).then(
              (data) => ({ ...data, results: withType(data?.results, "movie") }),
            ),
          Math.ceil(needed / 2) + 2,
          signal,
        ),
        fetchReleased(
          (page, abort) =>
            tmdbFetch(`/tv/top_rated?page=${page}`, apiKey, { signal: abort }).then(
              (data) => ({ ...data, results: withType(data?.results, "tv") }),
            ),
          Math.ceil(needed / 2) + 2,
          signal,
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
      // The ranking is TMDB's own weekly trend: no scoring, just the order.
      const items = await fetchReleased(
        (page, abort) =>
          tmdbFetch(`/trending/movie/week?page=${page}`, apiKey, { signal: abort }).then(
            (data) => ({ ...data, results: withType(data?.results, "movie") }),
          ),
        20,
        signal,
      );
      return items.slice(0, 10);
    }

    case "recommended":
      return loadRecommended({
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
  const [state, setState] = useState({ items: [], loading: true, error: null });
  const [reloadToken, setReloadToken] = useState(0);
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

  const signature = `${row?.id}|${stableNeeded}|${apiKey ? "key" : "nokey"}|${
    offline ? "off" : "on"
  }|${historySignal}|${reloadToken}`;

  useEffect(() => {
    if (!enabled || !row || !apiKey || offline) {
      setState({ items: [], loading: false, error: null });
      return undefined;
    }
    const run = ++runRef.current;
    const controller = new AbortController();
    setState((previous) => ({ ...previous, loading: true, error: null }));
    loadRow(row, {
      // Headroom: titles the user already watched are dropped at render time,
      // so a shelf must fetch a few more than it can show.
      needed: Math.ceil(stableNeeded * 1.5) + 8,
      apiKey,
      history,
      progress,
      watched,
      signal: controller.signal,
      rowFilterSets,
      hideWatchedMode,
    })
      .then((items) => {
        if (run === runRef.current) setState({ items, loading: false, error: null });
      })
      .catch((error) => {
        // The newest run always settles, so a shelf can never stay in its
        // loading state after an abort.
        if (run !== runRef.current) return;
        if (error?.name !== "AbortError") {
          logger.warn("home row failed", {
            row: row?.id,
            message: String(error?.message || error),
          });
        }
        setState({
          items: [],
          loading: false,
          error: error?.name === "AbortError" ? null : error,
        });
      });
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
