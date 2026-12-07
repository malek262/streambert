// ── Season counts for Next Up ────────────────────────────────────────────────
// A finished episode should advance a series to its next episode instead of
// dropping it from Continue Watching. That needs the episode count of every
// season, which TMDB returns with `/tv/{id}`.
//
// Counts barely change, so they are cached for a week in localStorage and
// fetched with a small worker pool.

import { useEffect, useMemo, useState } from "react";
import { tmdbFetch } from "./api";
import { storage, STORAGE_KEYS } from "./storage";
import { normalizeSeasonCounts } from "./nextUp.mjs";

const TTL = 7 * 24 * 60 * 60 * 1000;
const CONCURRENCY = 3;

function readCache() {
  const cache = storage.get(STORAGE_KEYS.SEASON_COUNTS_CACHE);
  return cache && typeof cache === "object" ? cache : {};
}

function writeCache(cache) {
  storage.set(STORAGE_KEYS.SEASON_COUNTS_CACHE, cache);
}

/**
 * @param {Array<{id: number, media_type: string}>} titles
 * @param {string} apiKey
 * @returns {Object<string, Array>} `tv_<id>` → [{ season_number, episode_count }]
 */
export default function useSeasonCounts(titles, apiKey) {
  const [counts, setCounts] = useState(() => {
    const cache = readCache();
    const now = Date.now();
    const out = {};
    for (const [key, entry] of Object.entries(cache)) {
      if (entry?.seasons && now - (entry.ts || 0) < TTL) out[key] = entry.seasons;
    }
    return out;
  });

  const missing = useMemo(() => {
    const out = [];
    const seen = new Set();
    for (const title of titles || []) {
      if (title?.media_type !== "tv" || title.id == null) continue;
      const key = `tv_${title.id}`;
      if (seen.has(key) || counts[key]) continue;
      seen.add(key);
      out.push({ key, id: title.id });
    }
    return out;
  }, [titles, counts]);

  const signature = missing.map((entry) => entry.key).join(",");

  useEffect(() => {
    if (!missing.length || !apiKey) return undefined;
    let cancelled = false;
    const cache = readCache();
    const queue = [...missing];

    (async () => {
      const next = {};
      const worker = async () => {
        while (queue.length && !cancelled) {
          const entry = queue.shift();
          try {
            const data = await tmdbFetch(`/tv/${entry.id}`, apiKey);
            const seasons = normalizeSeasonCounts(data?.seasons);
            if (!seasons.length) continue;
            next[entry.key] = seasons;
            cache[entry.key] = { seasons, ts: Date.now() };
          } catch {
            // A single missing show must not break the row.
          }
        }
      };
      await Promise.all(Array.from({ length: CONCURRENCY }, worker));
      if (cancelled) return;
      if (Object.keys(next).length) {
        writeCache(cache);
        setCounts((prev) => ({ ...prev, ...next }));
      }
    })();

    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [signature, apiKey]);

  return counts;
}
