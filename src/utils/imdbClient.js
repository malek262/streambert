import { useEffect, useState } from "react";
import { fetchImdbId } from "./api";
import { findByImdbId } from "./mediaMeta";
import { logger } from "./logger";

// ── IMDb (renderer side) ────────────────────────────────────────────────────
// The requests themselves live in the main process (src/ipc/imdb.js). This
// module is the thin renderer half: it never throws, so a caller can treat
// "no IMDb data" as a normal outcome.

/**
 * Ask the main-process IMDb client.
 * @returns {Promise<object|null>} the shaped payload, or null when IMDb could
 *          not answer (blocked, offline, unknown id, not in Electron).
 */
export async function imdbCall(op, args) {
  try {
    const result = await window.electron?.imdbCall?.(op, args);
    return result?.ok ? result.data : null;
  } catch (error) {
    logger.warn("imdb call failed", { op, message: String(error?.message || error) });
    return null;
  }
}

/**
 * Map IMDb ids onto TMDB items, a few lookups at a time.
 *
 * `findByImdbId` is cached and shared, so the same title is only ever looked
 * up once per session; titles TMDB does not know are dropped rather than
 * rendered as dead cards.
 *
 * @param {Array<{id: string}>} entries IMDb nodes
 * @param {string} apiKey
 * @param {object} options { limit, concurrency }
 * @returns {Promise<Array>} TMDB items in IMDb's order
 */
export async function resolveImdbItems(entries, apiKey, { limit = 40, concurrency = 4 } = {}) {
  const ids = [];
  const seen = new Set();
  for (const entry of entries || []) {
    const id = entry?.id;
    if (!id || seen.has(id)) continue;
    seen.add(id);
    ids.push(id);
    if (ids.length >= limit) break;
  }

  const out = [];
  for (let index = 0; index < ids.length; index += concurrency) {
    const batch = ids.slice(index, index + concurrency);
    const found = await Promise.all(
      batch.map((id) => findByImdbId(id, apiKey).catch(() => null)),
    );
    for (const item of found) if (item) out.push(item);
  }
  return out;
}

/**
 * IMDb facts for a detail page: ratings, Metacritic, certificate, keywords,
 * awards. Resolves the title's IMDb id through TMDB first.
 * @returns {{facts: object|null, loading: boolean}}
 */
export function useImdbTitle(type, id, apiKey, { enabled = true } = {}) {
  const [state, setState] = useState({ facts: null, loading: false });

  useEffect(() => {
    if (!enabled || !id || !apiKey) {
      setState({ facts: null, loading: false });
      return undefined;
    }
    let cancelled = false;
    setState({ facts: null, loading: true });

    (async () => {
      const imdbId = await fetchImdbId(type, id, apiKey).catch(() => null);
      if (!imdbId) {
        if (!cancelled) setState({ facts: null, loading: false });
        return;
      }
      const facts = await imdbCall("title", { imdbId });
      if (!cancelled) setState({ facts, loading: false });
    })();

    return () => {
      cancelled = true;
    };
  }, [type, id, apiKey, enabled]);

  return state;
}
