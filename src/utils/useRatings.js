import { useState, useEffect, useMemo } from "react";
import {
  fetchMovieRating,
  fetchTVRating,
  getAgeLimitSetting,
  getRatingCountry,
} from "./ageRating";
import { storage } from "./storage";

const CACHE_KEY = "ratingsCache";
const CACHE_TTL = 1000 * 60 * 60 * 24 * 7; // 7 days
const CONCURRENCY = 4;

// One cache object for the whole session: a page that streams its items in
// re-runs the effect many times, and every run must see what the previous one
// learned instead of reading a stale copy from storage.
let _cache = null;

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

function writeCache() {
  try {
    storage.set(CACHE_KEY, readCache());
  } catch {
    /* best effort */
  }
}

function evictStale() {
  const cache = readCache();
  const now = Date.now();
  let removed = false;
  for (const key of Object.keys(cache)) {
    if (now - (cache[key].ts || 0) > CACHE_TTL) {
      delete cache[key];
      removed = true;
    }
  }
  return removed;
}

// In-flight lookups are shared, so a cancelled run never leaves work that the
// next run has to pay for again.
const _inflight = new Map();

function fetchRatingOnce(type, id, apiKey, ratingCountry) {
  const cacheKey = `${type}_${id}_${ratingCountry}`;
  if (_inflight.has(cacheKey)) return _inflight.get(cacheKey);
  const promise = (
    type === "tv"
      ? fetchTVRating(id, apiKey, ratingCountry)
      : fetchMovieRating(id, apiKey, ratingCountry)
  )
    .catch(() => null)
    .finally(() => _inflight.delete(cacheKey));
  _inflight.set(cacheKey, promise);
  return promise;
}

/**
 * Hook that fetches + caches age ratings for an array of items.
 */
export function useRatings(items, runtimeApiKey = null) {
  const [ratingsMap, setRatingsMap] = useState({});
  // Read stable settings once — these only change when user visits Settings,
  // which unmounts/remounts affected pages anyway, so useState(init) is correct.
  const [ageLimitSetting] = useState(() => getAgeLimitSetting(storage));
  const [ratingCountry] = useState(() => getRatingCountry(storage));
  // The TMDB key lives in secure storage and is always passed in by App; the
  // old localStorage fallback was dead code that silently produced no ratings.
  const apiKey = runtimeApiKey;

  const itemsKey = useMemo(() => {
    if (!items?.length) return "";
    return items
      .map((i) => `${i.media_type === "tv" ? "tv" : "movie"}_${i.id}`)
      .sort()
      .join(",");
  }, [items]);

  useEffect(() => {
    if (!itemsKey || !apiKey) return undefined;

    const cache = readCache();
    let cacheModified = evictStale();

    // Seed from cache immediately (no flash)
    const initial = {};
    const missing = [];
    for (const item of items) {
      const type = item.media_type === "tv" ? "tv" : "movie";
      const cacheKey = `${type}_${item.id}_${ratingCountry}`;
      const entry = cache[cacheKey];
      if (entry && Date.now() - entry.ts <= CACHE_TTL) {
        initial[`${type}_${item.id}`] = {
          cert: entry.cert,
          minAge: entry.minAge,
        };
      } else {
        missing.push(item);
      }
    }

    if (Object.keys(initial).length) {
      setRatingsMap((prev) => ({ ...prev, ...initial }));
    }

    if (!missing.length) {
      if (cacheModified) writeCache();
      return undefined;
    }

    let cancelled = false;
    (async () => {
      // A shelf shows ~20 cards, so a small pool keeps the first paint fast
      // without turning into a burst against TMDB.
      const queue = [...missing];
      const worker = async () => {
        while (queue.length) {
          const item = queue.shift();
          const type = item.media_type === "tv" ? "tv" : "movie";
          const mapKey = `${type}_${item.id}`;
          const cacheKey = `${type}_${item.id}_${ratingCountry}`;
          const result = await fetchRatingOnce(type, item.id, apiKey, ratingCountry);
          if (!result) continue;
          // The cache is shared, so it is written even when this run was
          // superseded: the next run then needs no request at all.
          cache[cacheKey] = {
            cert: result.cert,
            minAge: result.minAge,
            ts: Date.now(),
          };
          cacheModified = true;
          if (!cancelled) setRatingsMap((prev) => ({ ...prev, [mapKey]: result }));
        }
      };
      await Promise.all(Array.from({ length: CONCURRENCY }, worker));
      if (cacheModified) writeCache();
    })();

    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [itemsKey, apiKey, ratingCountry]);

  return { ratingsMap, ageLimitSetting, ratingCountry };
}

export function getRatingForItem(item, ratingsMap) {
  const type = item.media_type === "tv" ? "tv" : "movie";
  return ratingsMap[`${type}_${item.id}`] || { cert: null, minAge: null };
}

/** Drop the age-rating cache (Settings → clear cache). */
export function clearRatingsCache() {
  // Mutated in place so an effect that is already running keeps writing into
  // the cache this function clears.
  const cache = readCache();
  for (const key of Object.keys(cache)) delete cache[key];
  try {
    storage.remove(CACHE_KEY);
  } catch {
    /* best effort */
  }
}
