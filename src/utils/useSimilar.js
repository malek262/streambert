import { useEffect, useState } from "react";
import { getTmdbLanguage, tmdbFetch } from "./api";
import { dedupeMediaItems } from "./discovery.mjs";
import { isUnreleasedItem } from "./dates.mjs";
import { storage } from "./storage";

const CACHE_KEY = "streambert_similarCache";
const TTL = 7 * 24 * 60 * 60 * 1000;
const MAX_ENTRIES = 300;
const MIN_RESULTS = 12;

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
 * Recommendations first, "similar" only when they are too few: one request in
 * the common case, two at most, and the result is cached for a week.
 */
async function fetchSimilar(type, id, apiKey) {
  const kind = type === "tv" ? "tv" : "movie";
  const own = Number(id);
  let items = [];
  try {
    const recommendations = await tmdbFetch(`/${kind}/${id}/recommendations`, apiKey);
    items = withType(recommendations?.results, kind);
  } catch {
    items = [];
  }
  if (items.length < MIN_RESULTS) {
    try {
      const similar = await tmdbFetch(`/${kind}/${id}/similar`, apiKey);
      items = [...items, ...withType(similar?.results, kind)];
    } catch {
      /* recommendations alone are fine */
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
    const key = `${type}_${id}_${getTmdbLanguage()}`;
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
