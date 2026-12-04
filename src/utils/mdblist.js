// ── MDBList (renderer) ───────────────────────────────────────────────────────
// Thin wrapper around the main-process client plus the two things the UI needs:
// turning MDBList list entries into TMDB-shaped media items, and a ratings store
// that survives restarts so the 1000 requests/day budget is not spent twice on
// the same titles.

import { useEffect, useMemo, useRef, useState } from "react";
import { tmdbFetch } from "./api";
import { secureStorage, storage, STORAGE_KEYS } from "./storage";
import { listReferenceLabel, parseListReference } from "./mdblistRef.mjs";

export { listReferenceLabel, parseListReference };

const RATINGS_CACHE_KEY = "mdblistRatingsCache";
const RATINGS_TTL = 7 * 24 * 60 * 60 * 1000; // 7 days
const MAX_CACHE_ENTRIES = 3000;
const BATCH_SIZE = 100;

let _keyPromise = null;
let _keyCache = null;

// ── API key ──────────────────────────────────────────────────────────────────

export function getMdblistKey() {
  if (!_keyPromise) {
    _keyPromise = secureStorage
      .get(STORAGE_KEYS.MDBLIST_API_KEY)
      .then((value) => {
        _keyCache = value || "";
        return _keyCache;
      })
      .catch(() => {
        _keyCache = "";
        return "";
      });
  }
  return _keyPromise;
}

export async function setMdblistKey(key) {
  const value = String(key ?? "").trim();
  await secureStorage.set(STORAGE_KEYS.MDBLIST_API_KEY, value);
  _keyCache = value;
  _keyPromise = Promise.resolve(value);
  return value;
}

/** Forget the in-memory key (used when settings are reset). */
export function resetMdblistKey() {
  _keyCache = null;
  _keyPromise = null;
}

// ── Calls ────────────────────────────────────────────────────────────────────

export async function mdblistCall(op, args = {}, { apiKey } = {}) {
  if (typeof window === "undefined" || !window.electron?.mdblistCall) {
    return { ok: false, error: "MDBList is unavailable", status: 0 };
  }
  const key = apiKey ?? (await getMdblistKey());
  return window.electron.mdblistCall(op, args, key);
}

export async function getMdblistQuota() {
  if (!window.electron?.mdblistQuota) return { known: false };
  return window.electron.mdblistQuota();
}

export async function clearMdblistCache() {
  if (!window.electron?.mdblistClearCache) return { ok: false };
  storage.remove(RATINGS_CACHE_KEY);
  return window.electron.mdblistClearCache();
}

/** Verify an API key without spending more than one request. */
export async function verifyMdblistKey(key) {
  const result = await mdblistCall("user", {}, { apiKey: key });
  if (!result.ok) {
    return { ok: false, error: result.error || "Invalid API key", status: result.status };
  }
  const data = result.data || {};
  return {
    ok: true,
    username: data.username || null,
    plan: data.plan || null,
    limit: data.rate_limit ?? data.api_requests ?? null,
    remaining: data.rate_limit_remaining ?? null,
    quota: result.quota || null,
  };
}

// ── Lists ────────────────────────────────────────────────────────────────────

/**
 * Items of a list, ordered by rank. Works with an API key (list id or
 * username/slug, ratings included) and without one (public JSON, ids only).
 */
export async function fetchListItems(list, options = {}) {
  const { limit = 60, signal } = options;
  const args = {
    limit,
    offset: options.offset || 0,
    append: options.append === false ? undefined : "genres,poster,description,ratings",
    sort: options.sort,
    order: options.order,
    unified: options.unified,
    genre: options.genre,
    genreOperator: options.genreOperator,
    releasedFrom: options.releasedFrom,
    releasedTo: options.releasedTo,
    scoreMin: options.scoreMin,
    scoreMax: options.scoreMax,
  };

  let result;
  if (list?.listId && list?.external) {
    result = await mdblistCall("externalItems", { ...args, listId: list.listId });
  } else if (list?.listId) {
    result = await mdblistCall("listItems", { ...args, listId: list.listId });
  } else if (list?.username && list?.slug) {
    result = await mdblistCall("listItems", {
      ...args,
      username: list.username,
      listname: list.slug,
    });
    if (!result.ok) {
      // No key, quota exhausted or the list is not reachable through the API:
      // public lists are also readable as plain JSON, without a key.
      const fallback = await mdblistCall("publicList", {
        username: list.username,
        listname: list.slug,
      });
      if (fallback.ok) result = fallback;
    }
  } else {
    return { ok: false, error: "Invalid list reference" };
  }

  if (!result.ok) return result;
  const payload = result.data || {};
  const movies = Array.isArray(payload.movies) ? payload.movies : [];
  const shows = Array.isArray(payload.shows) ? payload.shows : [];
  const items = [...movies, ...shows]
    .map((item, index) => ({
      ...item,
      mediatype: item?.mediatype || (index < movies.length ? "movie" : "show"),
      _order: Number.isFinite(Number(item?.rank)) ? Number(item.rank) : index + 1,
      _index: index,
    }))
    .sort((a, b) => a._order - b._order || a._index - b._index);

  return {
    ok: true,
    items,
    hasMore: payload.hasMore === true,
    cached: result.cached === true,
    stale: result.stale === true,
    source: payload.source || "api",
  };
}

// ── Ratings store ────────────────────────────────────────────────────────────

let _ratingsCache = null;
let _flushTimer = null;

function readRatingsCache() {
  if (_ratingsCache) return _ratingsCache;
  try {
    const raw = storage.get(RATINGS_CACHE_KEY);
    _ratingsCache = raw && typeof raw === "object" ? raw : {};
  } catch {
    _ratingsCache = {};
  }
  return _ratingsCache;
}

function flushRatingsCache() {
  try {
    const cache = readRatingsCache();
    const entries = Object.entries(cache);
    if (entries.length > MAX_CACHE_ENTRIES) {
      entries.sort((a, b) => (b[1].ts || 0) - (a[1].ts || 0));
      _ratingsCache = Object.fromEntries(entries.slice(0, MAX_CACHE_ENTRIES));
    }
    storage.set(RATINGS_CACHE_KEY, _ratingsCache);
  } catch {
    /* best effort */
  }
}

function scheduleRatingsFlush() {
  if (_flushTimer) return;
  _flushTimer = setTimeout(() => {
    _flushTimer = null;
    flushRatingsCache();
  }, 800);
}

export function itemKey(type, id) {
  return `${type === "tv" || type === "show" ? "tv" : "movie"}_${id}`;
}

function readEntry(key) {
  const entry = readRatingsCache()[key];
  if (!entry) return null;
  if (Date.now() - (entry.ts || 0) > RATINGS_TTL) return null;
  return entry;
}

function writeEntry(key, ratings) {
  const cache = readRatingsCache();
  cache[key] = { ts: Date.now(), ratings };
  scheduleRatingsFlush();
}

/** Merge ratings that arrived for free with a list response. */
export function rememberListRatings(items) {
  let changed = false;
  for (const item of items || []) {
    const ratings = normalizeRatings(item?.ratings);
    if (!ratings) continue;
    const key = itemKey(item?.mediatype, item?.id ?? item?.ids?.tmdb);
    if (!key || key.endsWith("_undefined")) continue;
    const existing = readEntry(key);
    if (existing && JSON.stringify(existing.ratings) === JSON.stringify(ratings)) continue;
    writeEntry(key, ratings);
    changed = true;
  }
  return changed;
}

const toNumber = (value) => {
  if (value === null || value === undefined || value === "") return null;
  const number = Number(value);
  return Number.isFinite(number) ? number : null;
};

function normalizeRatings(ratings) {
  if (!Array.isArray(ratings) || !ratings.length) return null;
  const out = {};
  for (const entry of ratings) {
    const source = String(entry?.source || "").toLowerCase();
    if (!source) continue;
    const value = toNumber(entry?.value);
    const score = toNumber(entry?.score);
    const votes = toNumber(entry?.votes);
    if (value == null && score == null) continue;
    out[source] = { value, score, votes };
  }
  return Object.keys(out).length ? out : null;
}

export function getCachedRatings(type, id) {
  return readEntry(itemKey(type, id))?.ratings || null;
}

/**
 * IMDb (and friends) for many titles at once.
 * One request per media type and rating source, cached for a week.
 */
export async function fetchRatingsBatch(type, ids, source = "imdb") {
  const kind = type === "tv" || type === "show" ? "show" : "movie";
  const unique = [...new Set((ids || []).map(Number).filter((id) => id > 0))];
  const out = {};
  const missing = [];
  for (const id of unique) {
    const cached = readEntry(itemKey(kind, id));
    if (cached?.ratings?.[source] != null) {
      out[id] = cached.ratings[source];
    } else {
      missing.push(id);
    }
  }
  for (let i = 0; i < missing.length; i += BATCH_SIZE) {
    const chunk = missing.slice(i, i + BATCH_SIZE);
    const result = await mdblistCall("ratingsBatch", {
      type: kind,
      source,
      ids: chunk,
    });
    if (!result.ok) break;
    const list = Array.isArray(result.data?.ratings) ? result.data.ratings : [];
    for (const entry of list) {
      const id = Number(entry?.id);
      const rating = Number(entry?.rating);
      if (!Number.isInteger(id) || !Number.isFinite(rating)) continue;
      out[id] = { value: rating, score: null, votes: null };
      const key = itemKey(kind, id);
      const existing = readEntry(key)?.ratings || {};
      writeEntry(key, { ...existing, [source]: out[id] });
    }
  }
  return out;
}

/** Every rating source MDBList knows for one title (detail pages). */
export async function fetchMediaRatings(type, id) {
  const kind = type === "tv" || type === "show" ? "show" : "movie";
  const key = itemKey(kind, id);
  const cached = readEntry(key);
  if (cached?.full) {
    return { ratings: cached.ratings, score: cached.score ?? null };
  }

  const result = await mdblistCall("mediaInfo", { type: kind, id });
  if (!result.ok) {
    return { ratings: cached?.ratings || null, score: cached?.score ?? null };
  }
  const ratings = normalizeRatings(result.data?.ratings) || {};
  const existing = readEntry(key)?.ratings || {};
  const merged = { ...existing, ...ratings };
  const score = toNumber(result.data?.score);
  const cache = readRatingsCache();
  cache[key] = { ts: Date.now(), ratings: merged, score, full: true };
  scheduleRatingsFlush();
  return { ratings: merged, score };
}

// ── Hooks ────────────────────────────────────────────────────────────────────

/**
 * IMDb ratings for a set of visible items.
 * Reads the cache first (no flash), then fills the gaps with one batch request
 * per media type.
 */
export function useMdblistRatings(items, { enabled = true } = {}) {
  const [ratings, setRatings] = useState({});
  const [hasKey, setHasKey] = useState(false);
  const requestRef = useRef(0);

  const ids = useMemo(() => {
    const movies = [];
    const shows = [];
    const seen = new Set();
    for (const item of items || []) {
      const id = Number(item?.id);
      if (!Number.isInteger(id) || id <= 0) continue;
      const type = item.media_type === "tv" ? "tv" : "movie";
      const key = `${type}_${id}`;
      if (seen.has(key)) continue;
      seen.add(key);
      (type === "tv" ? shows : movies).push(id);
    }
    return { movies, shows, signature: `${movies.join(",")}|${shows.join(",")}` };
  }, [items]);

  useEffect(() => {
    let cancelled = false;
    getMdblistKey().then((key) => {
      if (!cancelled) setHasKey(Boolean(key));
    });
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    if (!enabled) return undefined;
    const token = ++requestRef.current;
    const initial = {};
    for (const id of ids.movies) {
      const cached = getCachedRatings("movie", id);
      if (cached) initial[`movie_${id}`] = cached;
    }
    for (const id of ids.shows) {
      const cached = getCachedRatings("tv", id);
      if (cached) initial[`tv_${id}`] = cached;
    }
    if (Object.keys(initial).length) setRatings((prev) => ({ ...prev, ...initial }));

    (async () => {
      const key = await getMdblistKey();
      if (!key || token !== requestRef.current) return;
      const next = {};
      const movies = await fetchRatingsBatch("movie", ids.movies, "imdb");
      for (const [id, rating] of Object.entries(movies)) {
        next[`movie_${id}`] = { imdb: rating };
      }
      const shows = await fetchRatingsBatch("show", ids.shows, "imdb");
      for (const [id, rating] of Object.entries(shows)) {
        next[`tv_${id}`] = { imdb: rating };
      }
      if (token !== requestRef.current || !Object.keys(next).length) return;
      setRatings((prev) => {
        const merged = { ...prev };
        for (const [key2, value] of Object.entries(next)) {
          merged[key2] = { ...(merged[key2] || {}), ...value };
        }
        return merged;
      });
    })();

    return undefined;
  }, [ids.signature, enabled]);

  return { ratings, hasKey };
}

/** Full rating breakdown for one title (detail pages). */
export function useMediaRatings(type, id, { enabled = true } = {}) {
  const [state, setState] = useState(() => ({
    ratings: getCachedRatings(type, id),
    score: readEntry(itemKey(type, id))?.score ?? null,
  }));
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    if (!enabled || !id) return undefined;
    let cancelled = false;
    setState({
      ratings: getCachedRatings(type, id),
      score: readEntry(itemKey(type, id))?.score ?? null,
    });
    (async () => {
      const key = await getMdblistKey();
      if (!key || cancelled) return;
      setLoading(true);
      const next = await fetchMediaRatings(type, id);
      if (!cancelled) {
        setState(next);
        setLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [type, id, enabled]);

  return { ratings: state.ratings, score: state.score, loading };
}

// ── Hydration: MDBList entries → TMDB-shaped items ───────────────────────────

const normalizeTitle = (value) =>
  String(value ?? "")
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim();

function titlesMatch(a, b) {
  const left = normalizeTitle(a);
  const right = normalizeTitle(b);
  if (!left || !right) return false;
  if (left === right) return true;
  if (left.includes(right) || right.includes(left)) return true;
  const leftTokens = new Set(left.split(" ").filter(Boolean));
  const rightTokens = right.split(" ").filter(Boolean);
  const overlap = rightTokens.filter((token) => leftTokens.has(token)).length;
  return overlap > 0 && overlap / Math.max(leftTokens.size, rightTokens.length) >= 0.5;
}

/**
 * Turn MDBList entries into items the rest of the app understands.
 * Every entry is resolved against TMDB by id and verified by title: an id that
 * points at a different title is never shown (the id is re-resolved by search,
 * and dropped when that fails too).
 */
export async function hydrateItems(entries, apiKey, { signal, limit = 40 } = {}) {
  const list = (entries || []).slice(0, limit);
  const out = [];
  const seen = new Set();

  for (const entry of list) {
    if (signal?.aborted) break;
    const id = Number(entry?.ids?.tmdb ?? entry?.id);
    const type = entry?.mediatype === "show" ? "tv" : "movie";
    if (!Number.isInteger(id) || id <= 0) continue;
    const key = `${type}_${id}`;
    if (seen.has(key)) continue;
    seen.add(key);

    let details = null;
    try {
      details = await tmdbFetch(`/${type}/${id}`, apiKey, { signal });
    } catch (error) {
      if (error?.name === "AbortError") throw error;
      details = null;
    }

    const expected = entry?.title;
    if (!details || !matchesTitle(expected, details)) {
      // The id did not resolve to the expected title: search by title + year.
      details = await searchFallback(type, expected, entry?.release_year, apiKey, signal);
      if (!details) continue;
      const fallbackKey = `${type}_${details.id}`;
      if (seen.has(fallbackKey)) continue;
      seen.add(fallbackKey);
    }

    out.push({
      ...details,
      media_type: type,
      _mdblist: entry,
      _ratings: normalizeRatings(entry?.ratings) || null,
    });
  }

  return out;
}

/**
 * Compare against every title TMDB exposes: the metadata language may be
 * Arabic while MDBList reports the English / original title.
 */
function matchesTitle(expected, item) {
  return [
    item?.title,
    item?.name,
    item?.original_title,
    item?.original_name,
  ].some((candidate) => titlesMatch(expected, candidate));
}

async function searchFallback(type, title, year, apiKey, signal) {
  if (!title) return null;
  try {
    const query = new URLSearchParams({ query: String(title) });
    if (year) {
      query.set(type === "tv" ? "first_air_date_year" : "year", String(year));
    }
    const data = await tmdbFetch(`/search/${type}?${query.toString()}`, apiKey, {
      signal,
    });
    const results = Array.isArray(data?.results) ? data.results : [];
    const match = results.find((item) => matchesTitle(title, item));
    if (!match) return null;
    return tmdbFetch(`/${type}/${match.id}`, apiKey, { signal });
  } catch (error) {
    if (error?.name === "AbortError") throw error;
    return null;
  }
}

// ── Release helpers ──────────────────────────────────────────────────────────

/** True when a TMDB item has not been released yet. */
export function isUnreleased(item) {
  const raw = item?.release_date || item?.first_air_date;
  if (!raw) return false;
  const today = new Date();
  today.setHours(0, 0, 0, 0);
  const date = new Date(raw);
  return Number.isFinite(date.getTime()) && date > today;
}

// ── Row sources ──────────────────────────────────────────────────────────────

export async function fetchMyLists() {
  const result = await mdblistCall("myLists", { sort: "ranked" });
  if (!result.ok) return { ok: false, error: result.error, lists: [] };
  return { ok: true, lists: normalizeLists(result.data) };
}

export async function fetchTopLists() {
  const result = await mdblistCall("topLists", {});
  if (!result.ok) return { ok: false, error: result.error, lists: [] };
  return { ok: true, lists: normalizeLists(result.data) };
}

export async function searchLists(query) {
  const result = await mdblistCall("searchLists", { query });
  if (!result.ok) return { ok: false, error: result.error, lists: [] };
  return { ok: true, lists: normalizeLists(result.data) };
}

export async function fetchExternalLists() {
  const result = await mdblistCall("externalLists", {});
  if (!result.ok) return { ok: false, error: result.error, lists: [] };
  return { ok: true, lists: normalizeLists(result.data, { external: true }) };
}

function normalizeLists(payload, { external = false } = {}) {
  const rows = Array.isArray(payload) ? payload : [];
  return rows
    .filter((row) => row && (row.id != null || (row.user_name && row.slug)))
    .map((row) => ({
      id: row.id != null ? Number(row.id) : null,
      name: String(row.name || row.slug || "List"),
      slug: row.slug || null,
      username: row.user_name || row.username || null,
      items: Number(row.items) || 0,
      likes: Number(row.likes) || 0,
      mediatype: row.mediatype || null,
      dynamic: row.dynamic === true || row.type === "dynamic",
      external,
      source: row.source || null,
      description: row.description || "",
    }))
    .filter((row) => row.id != null || (row.username && row.slug));
}
