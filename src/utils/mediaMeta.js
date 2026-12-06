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

function pick(details) {
  return Object.fromEntries(
    FIELDS.filter((field) => details?.[field] !== undefined).map((field) => [
      field,
      details[field],
    ]),
  );
}

/** Cached metadata without a request; null when nothing is stored. */
export function getCachedMediaMeta(type, id) {
  const entry = readCache()[cacheKey(type, id)];
  if (!entry || Date.now() - (entry.ts || 0) > TTL) return null;
  return entry.data || null;
}

/**
 * Metadata for one title. Concurrent callers share a single request.
 * @returns {Promise<object|null>}
 */
export function fetchMediaMeta(type, id, apiKey, { signal } = {}) {
  const kind = type === "tv" ? "tv" : "movie";
  const key = cacheKey(kind, id);
  const cached = getCachedMediaMeta(kind, id);
  if (cached) return Promise.resolve(cached);
  if (_pending.has(key)) return _pending.get(key);

  const promise = tmdbFetch(`/${kind}/${id}`, apiKey, { signal })
    .then((details) => {
      const data = pick(details);
      if (Object.keys(data).length) {
        const cache = readCache();
        cache[key] = { ts: Date.now(), data };
        scheduleFlush();
      }
      return data;
    })
    .catch(() => null)
    .finally(() => _pending.delete(key));

  _pending.set(key, promise);
  return promise;
}

const IMDb_ID = /^tt\d{6,10}$/;

function cached(key) {
  const entry = readCache()[key];
  if (!entry || Date.now() - (entry.ts || 0) > TTL) return null;
  return entry.data || null;
}

function remember(key, data) {
  if (!data) return;
  const cache = readCache();
  cache[key] = { ts: Date.now(), data };
  scheduleFlush();
}

/**
 * TMDB title behind an IMDb id (`/find`), with its media type.
 * @returns {Promise<object|null>}
 */
export function findByImdbId(imdbId, apiKey, { signal } = {}) {
  const id = String(imdbId ?? "");
  if (!IMDb_ID.test(id)) return Promise.resolve(null);
  const key = `find_${id}_${getTmdbLanguage()}`;
  const hit = cached(key);
  if (hit) return Promise.resolve(hit);
  if (_pending.has(key)) return _pending.get(key);

  const promise = tmdbFetch(`/find/${id}?external_source=imdb_id`, apiKey, { signal })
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
    .catch(() => null)
    .finally(() => _pending.delete(key));

  _pending.set(key, promise);
  return promise;
}

/**
 * Best TMDB match for a title and year. The chosen result is cached, so a list
 * entry that only resolves through search costs one request per month.
 * @returns {Promise<object|null>}
 */
export function searchMedia(type, title, year, apiKey, { signal } = {}) {
  const kind = type === "tv" ? "tv" : "movie";
  const text = String(title ?? "").trim();
  if (!text) return Promise.resolve(null);
  const key = `search_${kind}_${text.toLowerCase()}_${year || ""}_${getTmdbLanguage()}`;
  const hit = cached(key);
  if (hit) return Promise.resolve(hit);
  if (_pending.has(key)) return _pending.get(key);

  const query = new URLSearchParams({ query: text });
  if (year) query.set(kind === "tv" ? "first_air_date_year" : "year", String(year));

  const promise = tmdbFetch(`/search/${kind}?${query.toString()}`, apiKey, { signal })
    .then((data) => {
      const match = pickSearchResult(data?.results, text, year);
      const result = match ? { ...pick(match), media_type: kind } : null;
      remember(key, result);
      return result;
    })
    .catch(() => null)
    .finally(() => _pending.delete(key));

  _pending.set(key, promise);
  return promise;
}

/** Drop the metadata cache (Settings → clear cache). */
export function clearMediaMetaCache() {
  _cache = {};
  _pending.clear();
  try {
    storage.remove(CACHE_KEY);
  } catch {
    /* best effort */
  }
}
