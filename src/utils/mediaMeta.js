// ── TMDB media metadata, cached on disk ───────────────────────────────────────
// Details that never change for a title (genres, artwork, ids) are fetched once
// and kept for a month, so views that need them repeatedly — the library's
// documentary grouping, for instance — cost a single request per title.

import { getTmdbLanguage, tmdbFetch } from "./api";
import { storage } from "./storage";
import { pickSearchResult } from "./titleMatch.mjs";

const CACHE_KEY = "streambert_mediaMetaCache";
const TTL = 30 * 24 * 60 * 60 * 1000;
const MAX_ENTRIES = 2000;

const FIELDS = [
  "id",
  "title",
  "name",
  "original_title",
  "original_name",
  "overview",
  "poster_path",
  "backdrop_path",
  "genres",
  "genre_ids",
  "vote_average",
  "vote_count",
  "popularity",
  "release_date",
  "first_air_date",
  "original_language",
  "origin_country",
  "number_of_seasons",
  "number_of_episodes",
  "status",
  "runtime",
  "imdb_id",
];

let _cache = null;
let _timer = null;
const _pending = new Map();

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

function scheduleFlush() {
  if (_timer) return;
  _timer = setTimeout(() => {
    _timer = null;
    flushCache();
  }, 800);
}

const cacheKey = (type, id) => `${type}_${id}_${getTmdbLanguage()}`;

// A title that cannot be resolved is remembered for an hour, so a list full of
// them does not re-request every time it is opened.
const MISS_TTL = 60 * 60 * 1000;

function pick(details) {
  return Object.fromEntries(
    FIELDS.filter((field) => details?.[field] !== undefined).map((field) => [
      field,
      details[field],
    ]),
  );
}

/**
 * Stored entry for a key: the data, null for a remembered miss, or undefined
 * when nothing usable is stored.
 */
function lookup(key) {
  const entry = readCache()[key];
  if (!entry) return undefined;
  const age = Date.now() - (entry.ts || 0);
  if (age > (entry.miss ? MISS_TTL : TTL)) return undefined;
  return entry.data || null;
}

function remember(key, data) {
  const cache = readCache();
  cache[key] = { ts: Date.now(), data: data || null, miss: !data };
  scheduleFlush();
}

/** Cached metadata without a request; null when nothing is stored. */
export function getCachedMediaMeta(type, id) {
  const hit = lookup(cacheKey(type, id));
  return hit === undefined ? null : hit;
}

// Requests are shared between callers, so an abort signal is deliberately not
// forwarded: one caller leaving must never cancel a lookup another caller is
// still waiting for. A caller that no longer needs the answer ignores it.
function shared(key, run) {
  if (_pending.has(key)) return _pending.get(key);
  const promise = run().finally(() => _pending.delete(key));
  _pending.set(key, promise);
  return promise;
}

/**
 * Metadata for one title. Concurrent callers share a single request.
 * @returns {Promise<object|null>}
 */
export function fetchMediaMeta(type, id, apiKey) {
  const kind = type === "tv" ? "tv" : "movie";
  const key = cacheKey(kind, id);
  const hit = lookup(key);
  if (hit !== undefined) return Promise.resolve(hit);

  return shared(key, () =>
    tmdbFetch(`/${kind}/${id}`, apiKey)
      .then((details) => {
        const data = pick(details);
        const result = Object.keys(data).length ? data : null;
        remember(key, result);
        return result;
      })
      .catch(() => null),
  );
}

const IMDb_ID = /^tt\d{6,10}$/;

/**
 * TMDB title behind an IMDb id (`/find`), with its media type.
 * @returns {Promise<object|null>}
 */
export function findByImdbId(imdbId, apiKey) {
  const id = String(imdbId ?? "");
  if (!IMDb_ID.test(id)) return Promise.resolve(null);
  const key = `find_${id}_${getTmdbLanguage()}`;
  const hit = lookup(key);
  if (hit !== undefined) return Promise.resolve(hit);

  return shared(key, () =>
    tmdbFetch(`/find/${id}?external_source=imdb_id`, apiKey)
      .then((data) => {
        const movie = data?.movie_results?.[0];
        const show = data?.tv_results?.[0];
        const found = movie || show || null;
        const result = found
          ? { ...pick(found), media_type: movie ? "movie" : "tv" }
          : null;
        remember(key, result);
        return result;
      })
      .catch(() => null),
  );
}

/**
 * Best TMDB match for a title and year. The chosen result is cached, so a list
 * entry that only resolves through search costs one request per month.
 * @returns {Promise<object|null>}
 */
export function searchMedia(type, title, year, apiKey) {
  const kind = type === "tv" ? "tv" : "movie";
  const text = String(title ?? "").trim();
  if (!text) return Promise.resolve(null);
  const key = `search_${kind}_${text.toLowerCase()}_${year || ""}_${getTmdbLanguage()}`;
  const hit = lookup(key);
  if (hit !== undefined) return Promise.resolve(hit);

  const query = new URLSearchParams({ query: text });
  if (year) query.set(kind === "tv" ? "first_air_date_year" : "year", String(year));

  return shared(key, () =>
    tmdbFetch(`/search/${kind}?${query.toString()}`, apiKey)
      .then((data) => {
        const match = pickSearchResult(data?.results, text, year);
        const result = match ? { ...pick(match), media_type: kind } : null;
        remember(key, result);
        return result;
      })
      .catch(() => null),
  );
}

/** Drop the metadata cache (Settings → clear cache). */
export function clearMediaMetaCache() {
  // Mutated in place: an effect that is already running holds a reference to
  // this object and would otherwise keep writing into a discarded copy.
  const cache = readCache();
  for (const key of Object.keys(cache)) delete cache[key];
  _pending.clear();
  try {
    storage.remove(CACHE_KEY);
  } catch {
    /* best effort */
  }
}
