// ── MDBList (renderer) ───────────────────────────────────────────────────────
// Thin wrapper around the main-process client plus the two things the UI needs:
// turning MDBList list entries into TMDB-shaped media items, and a ratings store
// that survives restarts so the 1000 requests/day budget is not spent twice on
// the same titles.

import { useEffect, useMemo, useRef, useState } from "react";
import { getTmdbLanguage, tmdbFetch } from "./api";
import { secureStorage, storage, STORAGE_KEYS } from "./storage";
import { listReferenceLabel, parseListReference } from "./mdblistRef.mjs";
import { entryMatches, pickSearchResult } from "./titleMatch.mjs";
import {
  entryMediaType,
  itemsFromEntries,
  normalizeEntryRatings,
} from "./mdblistEntry.mjs";

export { listReferenceLabel, parseListReference };
export {
  entryMediaType,
  entryToItem,
  itemsFromEntries,
  listGenreVocabulary,
  listMediaTypes,
} from "./mdblistEntry.mjs";

const RATINGS_CACHE_KEY = "mdblistRatingsCache";
const RATINGS_TTL = 7 * 24 * 60 * 60 * 1000; // 7 days
const MAX_CACHE_ENTRIES = 3000;
const BATCH_SIZE = 100;
// POST /{provider}/{type}/ takes up to 200 ids in one request.
const MEDIA_BATCH_SIZE = 200;
// POST /rating/{type}/{source} only accepts 10 ids on the free plan.
const RATING_CHUNK_SIZE = 10;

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
    // Cursor pagination supersedes offset; sending both is ambiguous.
    offset: options.cursor ? undefined : options.offset || 0,
    cursor: options.cursor,
    // ratings_all carries every source (IMDb, TMDB, MDBList, Rotten Tomatoes,
    // Metacritic, Trakt, Letterboxd, …) so sorting never needs another request.
    append:
      options.append === false
        ? undefined
        : "genres,poster,description,ratings_all",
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
      // The array an entry arrived in is the most reliable type signal when the
      // payload itself does not say (or says "tv" instead of "show").
      _source: index < movies.length ? "movies" : "shows",
      _order: Number.isFinite(Number(item?.rank)) ? Number(item.rank) : index + 1,
      _index: index,
    }))
    .sort((a, b) => a._order - b._order || a._index - b._index);

  return {
    ok: true,
    items,
    hasMore: payload.hasMore === true,
    nextCursor: payload.pagination?.next_cursor || null,
    cached: result.cached === true,
    stale: result.stale === true,
    source: payload.source || "api",
  };
}

/**
 * Every entry of a list, fetched once.
 *
 * A list is small (tens to a few hundred titles) and MDBList returns up to 1000
 * items per request with poster, genres, description and ratings appended, so
 * one request is enough for the whole list. Sorting, filtering and paging then
 * happen in memory and never cost another request.
 *
 * @returns {Promise<{ok: boolean, entries: Array, source: string, truncated: boolean, error?: string, status?: number}>}
 */
export async function fetchListEntries(list, options = {}) {
  const { maxItems = 1000, pageSize = 1000, releasedTo, signal } = options;
  const entries = [];
  let offset = 0;
  let cursor = null;
  let source = "api";
  let truncated = false;
  // ratings_all asks for every rating source; if the account cannot have it,
  // the basic set (IMDb, TMDB, MDBList) is used instead of failing the list.
  let append = undefined;

  while (entries.length < maxItems) {
    const limit = Math.min(pageSize, maxItems - entries.length);
    let page = await fetchListItems(list, {
      limit,
      offset,
      cursor,
      releasedTo,
      append,
      signal,
    });
    if (
      !page.ok &&
      append === undefined &&
      [400, 403, 422].includes(Number(page.status))
    ) {
      page = await fetchListItems(list, {
        limit,
        offset,
        cursor,
        releasedTo,
        append: "genres,poster,description,ratings",
        signal,
      });
      if (page.ok) append = "genres,poster,description,ratings";
    }
    if (!page.ok) {
      return {
        ok: false,
        entries: [],
        source: page.source || source,
        truncated: false,
        error: page.error,
        status: page.status,
      };
    }
    source = page.source;
    entries.push(...page.items);
    // The keyless public JSON is not paginated: one response is the whole list.
    if (page.source === "public-json" || !page.hasMore || !page.items.length) {
      break;
    }
    if (page.nextCursor) cursor = page.nextCursor;
    else offset += page.items.length;
    if (entries.length >= maxItems) truncated = true;
  }

  return { ok: true, entries, source, truncated };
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
    const key = itemKey(entryMediaType(item), item?.id ?? item?.ids?.tmdb);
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

const normalizeRatings = normalizeEntryRatings;

export function getCachedRatings(type, id) {
  return readEntry(itemKey(type, id))?.ratings || null;
}

/** { id → { source: {value, score, votes} } } from a batch media response. */
function ratingsFromMediaBatch(data) {
  const rows = Array.isArray(data)
    ? data
    : Array.isArray(data?.items)
      ? data.items
      : [
          ...(Array.isArray(data?.movies) ? data.movies : []),
          ...(Array.isArray(data?.shows) ? data.shows : []),
        ];
  const out = {};
  for (const row of rows) {
    const id = Number(row?.ids?.tmdb ?? row?.ids?.tmdbid ?? row?.id);
    if (!Number.isInteger(id) || id <= 0) continue;
    const ratings = normalizeEntryRatings(row?.ratings);
    if (ratings) out[id] = ratings;
  }
  return out;
}

/**
 * Ratings for many titles at once.
 * One request per 200 titles through the batch media endpoint (every source at
 * once); the per-source endpoint is only used as a fallback because the free
 * plan caps it at 10 ids. Results are cached for a week.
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

  for (let i = 0; i < missing.length; i += MEDIA_BATCH_SIZE) {
    const chunk = missing.slice(i, i + MEDIA_BATCH_SIZE);
    const batch = await mdblistCall("mediaBatch", { type: kind, ids: chunk });
    if (batch.ok) {
      const found = ratingsFromMediaBatch(batch.data);
      for (const [id, ratings] of Object.entries(found)) {
        const numeric = Number(id);
        const key = itemKey(kind, numeric);
        const existing = readEntry(key)?.ratings || {};
        writeEntry(key, { ...existing, ...ratings });
        if (ratings[source]) out[numeric] = ratings[source];
      }
      const stillMissing = chunk.filter((id) => !found[id]);
      if (!stillMissing.length) continue;
      // Anything the batch did not answer falls through to the per-source call.
      chunk.length = 0;
      chunk.push(...stillMissing);
    }

    for (let j = 0; j < chunk.length; j += RATING_CHUNK_SIZE) {
      const part = chunk.slice(j, j + RATING_CHUNK_SIZE);
      const result = await mdblistCall("ratingsBatch", {
        type: kind,
        source,
        ids: part,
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

const HYDRATE_CONCURRENCY = 6;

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
    const match = pickSearchResult(data?.results, title, year);
    if (!match) return null;
    return tmdbFetch(`/${type}/${match.id}`, apiKey, { signal });
  } catch (error) {
    if (error?.name === "AbortError") throw error;
    return null;
  }
}

async function hydrateOne(entry, apiKey, signal) {
  const id = Number(entry?.ids?.tmdb ?? entry?.id);
  const type = entry?.mediatype === "show" ? "tv" : "movie";
  if (!Number.isInteger(id) || id <= 0) return null;

  let details = null;
  try {
    details = await tmdbFetch(`/${type}/${id}`, apiKey, { signal });
  } catch (error) {
    if (error?.name === "AbortError") throw error;
    details = null;
  }

  if (!details || !entryMatches(entry, details)) {
    // The id did not resolve to the expected entry: look it up by title + year.
    details = await searchFallback(type, entry?.title, entry?.release_year, apiKey, signal);
    if (!details) return null;
  }

  return {
    ...details,
    media_type: type,
    _mdblist: entry,
    _ratings: normalizeRatings(entry?.ratings) || null,
    _tmdb: true,
  };
}

/**
 * Turn MDBList entries into items the rest of the app understands.
 * Entries are resolved against TMDB by id and verified (release year, plus the
 * title when both sides use the same script). Work runs in a small pool and
 * `onItem` reports each item as soon as it is ready, so a page paints
 * progressively instead of after the whole batch.
 *
 * @param {Array} entries
 * @param {string} apiKey
 * @param {{signal?: AbortSignal, limit?: number, concurrency?: number, onItem?: (item: object, index: number) => void}} options
 */
export async function hydrateItems(entries, apiKey, options = {}) {
  const { signal, limit = 40, concurrency = HYDRATE_CONCURRENCY, onItem } = options;
  const list = (entries || []).slice(0, limit);
  const results = new Array(list.length);
  let next = 0;

  const worker = async () => {
    while (next < list.length) {
      if (signal?.aborted) return;
      const index = next;
      next += 1;
      let item = null;
      try {
        item = await hydrateOne(list[index], apiKey, signal);
      } catch (error) {
        if (error?.name === "AbortError") return;
        item = null;
      }
      if (!item) continue;
      results[index] = item;
      onItem?.(item, index);
    }
  };

  await Promise.all(
    Array.from({ length: Math.min(concurrency, list.length) }, worker),
  );
  return results.filter(Boolean);
}

// ── TMDB enrichment ─────────────────────────────────────────────────────────
// List entries already carry everything a card needs. TMDB is only asked for
// what the payload cannot give: artwork for the keyless public JSON, and
// titles / overviews in the user's metadata language. Results are cached on
// disk for a week, so a list that was opened once costs nothing afterwards.

const META_CACHE_KEY = "streambert_tmdbMetaCache";
const META_TTL = 7 * 24 * 60 * 60 * 1000;
const META_MAX_ENTRIES = 3000;
const META_FIELDS = [
  "title",
  "name",
  "original_title",
  "original_name",
  "overview",
  "poster_path",
  "backdrop_path",
  "genre_ids",
  "genres",
  "vote_average",
  "vote_count",
  "popularity",
  "runtime",
  "release_date",
  "first_air_date",
  "imdb_id",
  "original_language",
  "origin_country",
  "status",
  "number_of_seasons",
  "number_of_episodes",
];

let _metaCache = null;
let _metaTimer = null;

function readMetaCache() {
  if (_metaCache) return _metaCache;
  try {
    const raw = storage.get(META_CACHE_KEY);
    _metaCache = raw && typeof raw === "object" ? raw : {};
  } catch {
    _metaCache = {};
  }
  return _metaCache;
}

function flushMetaCache() {
  try {
    const entries = Object.entries(readMetaCache());
    if (entries.length > META_MAX_ENTRIES) {
      entries.sort((a, b) => (b[1].ts || 0) - (a[1].ts || 0));
      _metaCache = Object.fromEntries(entries.slice(0, META_MAX_ENTRIES));
    }
    storage.set(META_CACHE_KEY, _metaCache);
  } catch {
    /* best effort */
  }
}

function scheduleMetaFlush() {
  if (_metaTimer) return;
  _metaTimer = setTimeout(() => {
    _metaTimer = null;
    flushMetaCache();
  }, 800);
}

function readMeta(key) {
  const entry = readMetaCache()[key];
  if (!entry) return null;
  if (Date.now() - (entry.ts || 0) > META_TTL) return null;
  return entry.data || null;
}

function writeMeta(key, data) {
  const cache = readMetaCache();
  cache[key] = { ts: Date.now(), data };
  scheduleMetaFlush();
}

const isEnglish = (language) => /^en\b/i.test(String(language || ""));

/** True when this item still needs a TMDB lookup. */
export function needsEnrichment(item, language) {
  if (!item?.id || item._tmdb) return false;
  if (!item.poster_path) return true;
  return !isEnglish(language);
}

function mergeMeta(item, meta, language) {
  const localized = !isEnglish(language);
  const merged = { ...item, ...meta, _tmdb: true };
  if (!localized) {
    // Same language on both sides: the payload's own text is kept.
    if (item.title) merged.title = item.title;
    if (item.name) merged.name = item.name;
    if (item.overview) merged.overview = item.overview;
  }
  merged.poster_path = meta.poster_path || item.poster_path || null;
  merged.backdrop_path = meta.backdrop_path || item.backdrop_path || null;
  merged.media_type = item.media_type;
  merged._mdblist = item._mdblist;
  merged._ratings = item._ratings;
  merged._fromMdblist = item._fromMdblist;
  // The list's own genre vocabulary drives the genre filter, so payload genres
  // win; TMDB only fills the gap.
  if (item.genre_ids?.length) {
    merged.genre_ids = item.genre_ids;
    merged.genres = item.genres;
  }
  return merged;
}

/**
 * Fill in what a list payload cannot provide.
 * @param {Array} items          items built by `itemsFromEntries`
 * @param {string} apiKey        TMDB key
 * @param {{signal?: AbortSignal, concurrency?: number, language?: string, onItem?: (item: object, index: number) => void}} options
 * @returns {Promise<Array>} a new array with the enriched items
 */
export async function enrichItems(items, apiKey, options = {}) {
  const { signal, concurrency = 6, onItem } = options;
  const language = options.language || getTmdbLanguage();
  const list = Array.isArray(items) ? items : [];
  const targets = [];
  list.forEach((item, index) => {
    if (needsEnrichment(item, language)) targets.push(index);
  });
  if (!targets.length) return list;

  const out = [...list];
  let next = 0;

  const worker = async () => {
    while (next < targets.length) {
      if (signal?.aborted) return;
      const index = targets[next];
      next += 1;
      const item = out[index];
      const type = item.media_type === "tv" ? "tv" : "movie";
      const cacheKey = `${type}_${item.id}_${language}`;
      let meta = readMeta(cacheKey);
      if (!meta) {
        try {
          const details = await tmdbFetch(`/${type}/${item.id}`, apiKey, { signal });
          meta = Object.fromEntries(
            META_FIELDS.filter((field) => details?.[field] !== undefined).map(
              (field) => [field, details[field]],
            ),
          );
          if (Object.keys(meta).length) writeMeta(cacheKey, meta);
        } catch (error) {
          if (error?.name === "AbortError") return;
          meta = null;
        }
      }
      if (!meta) continue;
      const merged = mergeMeta(item, meta, language);
      out[index] = merged;
      onItem?.(merged, index);
    }
  };

  await Promise.all(
    Array.from({ length: Math.min(concurrency, targets.length) }, worker),
  );
  return out;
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
