// ── Watched list hook ───────────────────────────────────────────────────────
// Groups the watched flags into titles and resolves the few that carry no
// metadata (marks made before records existed) through the shared TMDB cache.

import { useEffect, useMemo, useState } from "react";
import { fetchMediaMeta, getCachedMediaMeta } from "./mediaMeta";
import { groupWatched } from "./watchedGroup.mjs";

const MAX_RESOLVE = 120;
const CONCURRENCY = 3;

const metaOf = (meta) => ({
  title: meta.title || meta.name || "",
  poster_path: meta.poster_path || null,
  backdrop_path: meta.backdrop_path || null,
  year: String(meta.release_date || meta.first_air_date || "").slice(0, 4) || null,
  vote_average: meta.vote_average ?? null,
});

/**
 * Watched titles, ready to render.
 * @returns {Array} groups, most recently watched first
 */
export default function useWatchedItems(watched, records, history, apiKey) {
  const groups = useMemo(
    () => groupWatched(watched, records, history),
    [watched, records, history],
  );
  const [resolved, setResolved] = useState({});

  const missing = useMemo(
    () => groups.filter((group) => group.needsMeta && !resolved[group.key]),
    [groups, resolved],
  );
  const signature = missing.map((group) => group.key).join(",");

  useEffect(() => {
    if (!missing.length || !apiKey) return undefined;
    let cancelled = false;

    const known = {};
    for (const group of missing) {
      const cached = getCachedMediaMeta(group.media_type, group.id);
      if (cached) known[group.key] = metaOf(cached);
    }
    if (Object.keys(known).length) setResolved((prev) => ({ ...prev, ...known }));

    const queue = missing.filter((group) => !known[group.key]).slice(0, MAX_RESOLVE);
    if (!queue.length) return undefined;

    (async () => {
      const next = {};
      const worker = async () => {
        while (queue.length && !cancelled) {
          const group = queue.shift();
          const meta = await fetchMediaMeta(group.media_type, group.id, apiKey);
          if (meta) next[group.key] = metaOf(meta);
        }
      };
      await Promise.all(Array.from({ length: CONCURRENCY }, worker));
      if (!cancelled && Object.keys(next).length) {
        setResolved((prev) => ({ ...prev, ...next }));
      }
    })();

    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [signature, apiKey]);

  return useMemo(
    () =>
      groups.map((group) => {
        const meta = resolved[group.key];
        return meta ? { ...group, ...meta, needsMeta: false } : group;
      }),
    [groups, resolved],
  );
}
