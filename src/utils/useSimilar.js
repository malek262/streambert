import { useEffect, useState } from "react";
import { fetchImdbId, getTmdbLanguage, tmdbFetch } from "./api";
import { findByImdbId } from "./mediaMeta";
import { dedupeMediaItems } from "./discovery.mjs";
import { isUnreleasedItem } from "./dates.mjs";
import { mergeImdbFirst } from "./imdbSimilar.mjs";
import { storage } from "./storage";

const CACHE_KEY = "streambert_similarCache";
// Bumped when the shelf's sources change, so an older list is not reused.
const CACHE_VERSION = 2;
const TTL = 7 * 24 * 60 * 60 * 1000;
const MAX_ENTRIES = 300;
const MIN_RESULTS = 12;
// How many titles IMDb's own "more like this" is asked for.
const IMDB_FIRST = 20;

let _cache = null;
let _timer = null;

function readCache() {
  if (_cache) return _cache;
  try {
    const raw = storage.get(CACHE_KEY);
    _cache = raw && typeof raw === "object" ? raw : {};
  } catch {
    _cache = {};
  }
  return _cache;
}

function flushCache() {
  try {
    const entries = Object.entries(readCache());
    if (entries.length > MAX_ENTRIES) {
      entries.sort((a, b) => (b[1].ts || 0) - (a[1].ts || 0));
      _cache = Object.fromEntries(entries.slice(0, MAX_ENTRIES));
    }
    storage.set(CACHE_KEY, _cache);
  } catch {
    /* best effort */
  }
}

function writeEntry(key, data) {
  const cache = readCache();
  cache[key] = { ts: Date.now(), data };
  if (!_timer) {
    _timer = setTimeout(() => {
      _timer = null;
      flushCache();
    }, 800);
  }
}

const withType = (items, type) =>
  (items || []).map((item) => ({ ...item, media_type: type }));

/**
 * IMDb's own "More like this", mapped onto TMDB items so the cards open the
 * app's detail pages.
 *
 * TMDB id → IMDb id → IMDb list → TMDB items. Every step can fail (a title
 * without an IMDb id, a blocked endpoint, a title TMDB does not know), and any
 * failure simply yields an empty list: the shelf then falls back to TMDB.
 */
async function fetchImdbSimilar(type, id, apiKey) {
  if (!window.electron?.imdbCall) return [];
  const imdbId = await fetchImdbId(type, id, apiKey).catch(() => null);
  if (!imdbId) return [];

  const result = await window.electron
    .imdbCall("moreLikeThis", { imdbId, first: IMDB_FIRST })
    .catch(() => null);
  const entries = result?.ok ? result.data?.items : null;
  if (!Array.isArray(entries) || !entries.length) return [];

  const found = await Promise.all(
    entries.map((entry) => findByImdbId(entry?.id, apiKey).catch(() => null)),
  );
  return found.filter(Boolean);
}

/**
 * IMDb's list first, TMDB's recommendations after it, and "similar" only when
 * the result is still thin. The result is cached for a week.
 */
async function fetchSimilar(type, id, apiKey) {
  const kind = type === "tv" ? "tv" : "movie";
  const own = Number(id);

  const [imdbItems, recommendations] = await Promise.all([
    fetchImdbSimilar(type, id, apiKey),
    tmdbFetch(`/${kind}/${id}/recommendations`, apiKey)
      .then((data) => withType(data?.results, kind))
      .catch(() => []),
  ]);

  let items = mergeImdbFirst(imdbItems, recommendations, { limit: 40 });

  if (items.length < MIN_RESULTS) {
    try {
      const similar = await tmdbFetch(`/${kind}/${id}/similar`, apiKey);
      items = mergeImdbFirst(items, withType(similar?.results, kind), { limit: 40 });
    } catch {
      /* what we have is fine */
    }
  }

  return dedupeMediaItems(items).filter(
    (item) => item.id !== own && !isUnreleasedItem(item),
  );
}

/**
 * "More like this" for a detail page.
 * @returns {{items: Array, loading: boolean}}
 */
export function useSimilar(type, id, apiKey, { enabled = true, limit = 18 } = {}) {
  const [state, setState] = useState({ items: [], loading: false });

  useEffect(() => {
    if (!enabled || !id || !apiKey) {
      setState({ items: [], loading: false });
      return undefined;
    }
    const key = `${type}_${id}_${getTmdbLanguage()}_v${CACHE_VERSION}`;
    const entry = readCache()[key];
    if (entry && Date.now() - (entry.ts || 0) <= TTL) {
      setState({ items: (entry.data || []).slice(0, limit), loading: false });
      return undefined;
    }

    let cancelled = false;
    setState({ items: [], loading: true });
    fetchSimilar(type, id, apiKey)
      .then((items) => {
        if (cancelled) return;
        writeEntry(key, items);
        setState({ items: items.slice(0, limit), loading: false });
      })
      .catch(() => {
        if (!cancelled) setState({ items: [], loading: false });
      });

    return () => {
      cancelled = true;
    };
  }, [type, id, apiKey, enabled, limit]);

  return state;
}

/** Drop the recommendation cache (Settings → clear cache). */
export function clearSimilarCache() {
  const cache = readCache();
  for (const key of Object.keys(cache)) delete cache[key];
  try {
    storage.remove(CACHE_KEY);
  } catch {
    /* best effort */
  }
}
