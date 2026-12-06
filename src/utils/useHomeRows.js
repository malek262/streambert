// ── Home row data ────────────────────────────────────────────────────────────
// One hook per row kind. Every row hides unreleased titles and keeps fetching
// pages until the shelf can be filled, so a shelf never shows a half-empty
// second row just because TMDB mixed upcoming titles into the list.

import { useEffect, useRef, useState } from "react";
import { fetchDiscover, tmdbFetch } from "./api";
import { dedupeMediaItems } from "./discovery.mjs";
import { localDate } from "./dates.mjs";
import { progressKeyOf } from "./historyGroup.mjs";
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
function recentSources(history, { count = SEED_COUNT, progress = {}, watched = {} } = {}) {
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

async function loadRow(row, { needed, apiKey, history, progress, watched, signal }) {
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
      const built = itemsFromEntries(entries).slice(0, needed + 6);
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

    case "recommended": {
      const sources = recentSources(history, { progress, watched });
      if (!sources.length) return [];
      const watchedKeys = new Set(
        (history || []).map((entry) => `${entry.media_type || "movie"}_${entry.id}`),
      );
      const groups = await Promise.all(
        sources.map(async (source) => {
          const type = source.media_type === "tv" ? "tv" : "movie";
          try {
            const recommendations = await tmdbFetch(
              `/${type}/${source.id}/recommendations`,
              apiKey,
              { signal },
            );
            if (recommendations?.results?.length) {
              return withType(recommendations.results, type);
            }
            const similar = await tmdbFetch(
              `/${type}/${source.id}/similar`,
              apiKey,
              { signal },
            );
            return withType(similar?.results, type);
          } catch (error) {
            if (error?.name === "AbortError") throw error;
            return [];
          }
        }),
      );
      const merged = [];
      const maxLen = Math.max(...groups.map((group) => group.length), 0);
      for (let index = 0; index < maxLen; index += 1) {
        for (const group of groups) {
          if (group[index]) merged.push(group[index]);
        }
      }
      return dedupeMediaItems(merged).filter(
        (item) =>
          !isUnreleased(item) &&
          !watchedKeys.has(`${item.media_type}_${item.id}`),
      );
    }

    default:
      return [];
  }
}

/**
 * @param {object} row       row definition from homeLayout
 * @param {object} options   { needed, apiKey, offline, history, enabled }
 * @returns {{items: Array, loading: boolean, error: Error|null}}
 */
export function useHomeRow(
  row,
  { needed, apiKey, offline, history, progress = {}, watched = {}, enabled = true },
) {
  const [state, setState] = useState({ items: [], loading: true, error: null });
  const runRef = useRef(0);
  // Only the recommendation shelf reads the watch history, and it refetches
  // when its seeds change — not merely when the history grows.
  const historySignal =
    row?.id === "recommended"
      ? recentSources(history, { progress, watched })
          .map(mediaKeyOfRow)
          .join(",")
      : "";
  const signature = `${row?.id}|${needed}|${apiKey ? "key" : "nokey"}|${
    offline ? "off" : "on"
  }|${historySignal}`;

  useEffect(() => {
    if (!enabled || !row || !apiKey || offline) {
      setState({ items: [], loading: false, error: null });
      return undefined;
    }
    const run = ++runRef.current;
    const controller = new AbortController();
    setState((previous) => ({ ...previous, loading: true, error: null }));
    loadRow(row, {
      needed,
      apiKey,
      history,
      progress,
      watched,
      signal: controller.signal,
    })
      .then((items) => {
        if (run === runRef.current) setState({ items, loading: false, error: null });
      })
      .catch((error) => {
        // The newest run always settles, so a shelf can never stay in its
        // loading state after an abort.
        if (run !== runRef.current) return;
        setState({
          items: [],
          loading: false,
          error: error?.name === "AbortError" ? null : error,
        });
      });
    return () => controller.abort();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [signature]);

  return state;
}
