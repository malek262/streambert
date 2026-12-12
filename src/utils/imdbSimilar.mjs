// ── "More like this" ordering ───────────────────────────────────────────────
// IMDb's own list is the primary source; TMDB's recommendations fill the tail.
// Pure module (no React, no storage, no network) so `node --test` can import it.

/**
 * Merge two candidate lists, IMDb first, without duplicates.
 *
 * A title is identified by its TMDB media key, because that is what the app
 * navigates with — the same film can arrive from both sources.
 *
 * @param {Array} imdbItems  TMDB items resolved from IMDb's list
 * @param {Array} tmdbItems  TMDB's own recommendations
 * @param {object} options   { limit }
 * @returns {Array} the merged list, at most `limit` long
 */
export function mergeImdbFirst(imdbItems = [], tmdbItems = [], { limit = 18 } = {}) {
  const out = [];
  const seen = new Set();

  for (const item of [...(imdbItems || []), ...(tmdbItems || [])]) {
    const id = Number(item?.id);
    if (!Number.isFinite(id)) continue;
    const key = `${item.media_type === "tv" ? "tv" : "movie"}_${id}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(item);
    if (out.length >= limit) break;
  }

  return out;
}
