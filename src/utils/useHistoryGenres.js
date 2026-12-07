import { useEffect, useMemo, useState } from "react";
import { fetchMediaMeta, getCachedMediaMeta } from "./mediaMeta";
import { mediaKeyOf } from "./historyGroup.mjs";

const MAX_BACKFILL = 200;
const CONCURRENCY = 3;

/**
 * Genres for history rows that were stored before the app kept them.
 *
 * New rows carry their genres, so this only runs for older entries: at most
 * MAX_BACKFILL titles per session, each fetched once and cached for a month.
 *
 * @returns {Object<string, Array>} media key → genres
 */
export default function useHistoryGenres(history, apiKey) {
  const [genres, setGenres] = useState({});

  const missing = useMemo(() => {
    const seen = new Set();
    const out = [];
    for (const entry of history || []) {
      if (!entry?.id || entry.genres?.length) continue;
      const key = mediaKeyOf(entry);
      if (!key || seen.has(key)) continue;
      seen.add(key);
      const type = entry.media_type === "tv" ? "tv" : "movie";
      const cached = getCachedMediaMeta(type, entry.id);
      if (cached?.genres?.length) {
        out.push({ key, type, id: entry.id, genres: cached.genres, cached: true });
      } else {
        out.push({ key, type, id: entry.id, genres: null, cached: false });
      }
    }
    return out;
  }, [history]);

  const signature = missing.map((item) => item.key).join(",");

  useEffect(() => {
    if (!missing.length) return undefined;
    let cancelled = false;

    // Anything already on disk is applied without a request.
    const known = {};
    for (const item of missing) {
      if (item.genres) known[item.key] = item.genres;
    }
    if (Object.keys(known).length) {
      setGenres((prev) => ({ ...prev, ...known }));
    }

    const queue = missing.filter((item) => !item.genres).slice(0, MAX_BACKFILL);
    if (!queue.length || !apiKey) return undefined;

    (async () => {
      const next = {};
      const worker = async () => {
        while (queue.length && !cancelled) {
          const item = queue.shift();
          const meta = await fetchMediaMeta(item.type, item.id, apiKey);
          if (meta?.genres?.length) next[item.key] = meta.genres;
        }
      };
      await Promise.all(Array.from({ length: CONCURRENCY }, worker));
      if (!cancelled && Object.keys(next).length) {
        setGenres((prev) => ({ ...prev, ...next }));
      }
    })();

    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [signature, apiKey]);

  return genres;
}
