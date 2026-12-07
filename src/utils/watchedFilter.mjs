// ── Watched / started filtering for Home, Discover and Search ────────────────
// A row should not keep offering titles the user already watched. Two signals
// count as "seen":
//   • the watched flag map (any key of the title: base key or episode key)
//   • the watch history (the user pressed play at least once)
// Both are reduced to title keys once, so filtering a row is a Set lookup.
//
// Pure module (no React) so `node --test` can import it.

/** Title key of an item (`movie_12`, `tv_45`). */
export function titleKeyOf(item) {
  if (!item || item.id == null) return "";
  const type = item.media_type === "tv" ? "tv" : item.media_type === "movie" ? "movie" : item.first_air_date ? "tv" : "movie";
  return `${type}_${item.id}`;
}

/** Every title key that carries at least one watched flag. */
export function buildWatchedTitleKeys(watched = {}) {
  const out = new Set();
  for (const [key, flagged] of Object.entries(watched || {})) {
    if (!flagged) continue;
    const match = /^(movie|tv)_\d+/.exec(key);
    if (match) out.add(match[0]);
  }
  return out;
}

/** Every title key that appears in the watch history. */
export function buildHistoryTitleKeys(history = []) {
  const out = new Set();
  for (const row of Array.isArray(history) ? history : []) {
    const key = titleKeyOf(row);
    if (key) out.add(key);
  }
  return out;
}

/**
 * @param {object} item
 * @param {object} sets  { watchedKeys: Set, historyKeys: Set, hiddenKeys: Set }
 * @returns {"none"|"started"|"watched"|"hidden"}
 */
export function seenState(item, sets = {}) {
  const key = titleKeyOf(item);
  if (!key) return "none";
  const { hiddenKeys, watchedKeys, historyKeys } = sets || {};
  if (hiddenKeys?.has(key)) return "hidden";
  if (watchedKeys?.has(key)) return "watched";
  if (historyKeys?.has(key)) return "started";
  return "none";
}

/**
 * Should this item be left out of a discovery row?
 *
 * `mode`:
 *   "watched"  – only titles with a watched flag are hidden (default)
 *   "started"  – anything the user played at least once is hidden
 *   "off"      – nothing is hidden
 */
export function shouldHideFromRows(item, sets = {}, mode = "watched") {
  const state = seenState(item, sets);
  if (state === "hidden") return true;
  if (mode === "off") return false;
  if (mode === "started") return state !== "none";
  return state === "watched";
}

/** Filter a row of items, keeping the order. */
export function filterRowItems(items, sets = {}, mode = "watched") {
  if (!Array.isArray(items)) return [];
  if (mode === "off" && !sets?.hiddenKeys?.size) return items;
  return items.filter((item) => !shouldHideFromRows(item, sets, mode));
}
