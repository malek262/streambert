// ── MDBList client (main process) ───────────────────────────────────────────
// The MDBList API is called from the main process so the renderer never hits
// CORS, and so every response can be cached on disk: the free plan allows only
// 1000 requests per day, shared by all apps using the same key.
//
// Exports:
//   register()            – IPC handler ("mdblist-call" + "mdblist-quota")
//   call(op, args, key)   – direct entry point (used by tests / debugging)
//   _internal             – pure helpers (URL building, validation, shaping)
//
// Everything here is CommonJS on purpose: an asar cannot resolve ESM from
// src/utils (see test/packaging.test.mjs).

const fs = require("fs");
const path = require("path");

const API_BASE = "https://api.mdblist.com";
const SITE_BASE = "https://mdblist.com";
const CACHE_VERSION = 2;
const CACHE_MAX_ENTRIES = 800;
const CACHE_WRITE_DELAY_MS = 1500;
const DEFAULT_TIMEOUT_MS = 20000;
const MAX_BATCH_IDS = 100;
// POST /{provider}/{type}/ resolves up to 200 titles with their ratings in one
// request; the per-source rating endpoint only allows 10 ids on the free plan.
const MAX_MEDIA_BATCH_IDS = 200;

// ── Cache TTLs (ms) ─────────────────────────────────────────────────────────
// Ratings barely move, lists change a few times a day, catalog queries are
// user driven but expensive (plan-limited), so every class gets its own TTL.
const TTL = {
  user: 60 * 60 * 1000, // 1 h
  lists: 6 * 60 * 60 * 1000, // 6 h
  // A list changes a few times a day at most, and its cache entry already
  // carries the release boundary, so a day of reuse costs no request.
  listItems: 24 * 60 * 60 * 1000, // 24 h
  media: 7 * 24 * 60 * 60 * 1000, // 7 d
  ratings: 7 * 24 * 60 * 60 * 1000, // 7 d
  // MDBList counts every distinct catalog query against a per-plan allowance
  // that resets weekly, so re-running the same filters must not re-request.
  catalog: 24 * 60 * 60 * 1000, // 24 h
  genres: 30 * 24 * 60 * 60 * 1000, // 30 d
  search: 60 * 60 * 1000, // 1 h
};

const MEDIA_TYPES = new Set(["movie", "show", "any"]);
const RATING_SOURCES = new Set([
  "trakt",
  "imdb",
  "tmdb",
  "letterboxd",
  "tomatoes",
  "audience",
  "metacritic",
  "rogerebert",
  "mal",
  "score",
  "score_average",
]);
const ID_PROVIDERS = new Set(["imdb", "tmdb", "trakt", "tvdb", "mal", "mdblist"]);
const LIST_SORTS = new Set([
  "rank",
  "score",
  "usort",
  "score_average",
  "released",
  "releasedigital",
  "imdbrating",
  "imdbvotes",
  "last_air_date",
  "imdbpopular",
  "tmdbpopular",
  "rogerebert",
  "rtomatoes",
  "rtaudience",
  "metacritic",
  "myanimelist",
  "letterrating",
  "lettervotes",
  "budget",
  "revenue",
  "runtime",
  "title",
  "sort_title",
  "added",
  "random",
]);
const CATALOG_SORTS = new Set([
  "score",
  "score_average",
  "released",
  "releasedigital",
  "imdbrating",
  "imdbvotes",
  "imdbpopular",
  "tmdbpopular",
  "metacritic",
  "rtomatoes",
  "rtaudience",
  "letterrating",
  "title",
]);

// ── Input validation ─────────────────────────────────────────────────────────

const isDigits = (value) => /^\d{1,12}$/.test(String(value ?? ""));
const isSlug = (value) =>
  /^[a-z0-9][a-z0-9._-]{0,80}$/i.test(String(value ?? ""));
const isImdbId = (value) => /^tt\d{6,10}$/.test(String(value ?? ""));
const isDate = (value) => /^\d{4}-\d{2}-\d{2}$/.test(String(value ?? ""));
const isInt = (value, min, max) => {
  const number = Number(value);
  return Number.isInteger(number) && number >= min && number <= max;
};
const isYear = (value) => isInt(value, 1870, 2100);

function clampInt(value, min, max, fallback) {
  const number = Number(value);
  if (!Number.isFinite(number)) return fallback;
  return Math.min(max, Math.max(min, Math.trunc(number)));
}

function cleanString(value, max = 120) {
  const text = String(value ?? "").trim();
  return text ? text.slice(0, max) : "";
}

/** Keep only the query parameters that are safe and meaningful. */
function sanitizeParams(params = {}) {
  const out = {};
  for (const [key, value] of Object.entries(params)) {
    if (value === undefined || value === null || value === "") continue;
    if (typeof value === "boolean") {
      out[key] = value ? "true" : "false";
      continue;
    }
    if (typeof value === "number") {
      if (Number.isFinite(value)) out[key] = String(value);
      continue;
    }
    const text = cleanString(value, 200);
    if (text) out[key] = text;
  }
  return out;
}

// ── Op table ─────────────────────────────────────────────────────────────────
// Each op maps validated arguments onto a request. `key` marks the ops that
// need an API key; `cache` picks the TTL bucket.

function buildRequest(op, args = {}) {
  switch (op) {
    case "user":
      return { path: "/user", params: {}, ttl: TTL.user, needsKey: true };

    case "myLists":
      return {
        path: "/lists/user",
        params: {
          sort: ["ranked", "name", "created"].includes(args.sort)
            ? args.sort
            : undefined,
          unified: args.unified === true ? true : undefined,
        },
        ttl: TTL.lists,
        needsKey: true,
      };

    case "userLists": {
      if (!isSlug(args.username)) return { error: "Invalid username" };
      return {
        path: `/lists/user/${encodeURIComponent(args.username)}`,
        params: {},
        ttl: TTL.lists,
        needsKey: true,
      };
    }

    case "topLists":
      return { path: "/lists/top", params: {}, ttl: TTL.lists, needsKey: true };

    case "searchLists": {
      const query = cleanString(args.query, 100);
      if (!query) return { error: "Missing query" };
      return {
        path: "/lists/search",
        params: { query },
        ttl: TTL.lists,
        needsKey: true,
      };
    }

    case "listInfo": {
      if (!isDigits(args.listId)) return { error: "Invalid list id" };
      return {
        path: `/lists/${args.listId}`,
        params: {},
        ttl: TTL.lists,
        needsKey: true,
      };
    }

    case "listItems":
    case "externalItems": {
      const params = {
        limit: clampInt(args.limit, 1, 1000, 100),
        offset: clampInt(args.offset, 0, 100000, 0),
        // Cursor pagination is the current mechanism; offset is deprecated.
        cursor: cleanString(args.cursor, 200) || undefined,
        append_to_response: args.append
          ? cleanString(args.append, 120)
          : undefined,
        sort: LIST_SORTS.has(args.sort) ? args.sort : undefined,
        order: args.order === "asc" || args.order === "desc" ? args.order : undefined,
        unified: args.unified === true ? true : undefined,
        filter_genre: cleanString(args.genre, 120) || undefined,
        genre_operator: args.genreOperator === "and" ? "and" : undefined,
        released_from: isDate(args.releasedFrom) ? args.releasedFrom : undefined,
        released_to: isDate(args.releasedTo) ? args.releasedTo : undefined,
        filter_score_min: isInt(args.scoreMin, 0, 100) ? args.scoreMin : undefined,
        filter_score_max: isInt(args.scoreMax, 0, 100) ? args.scoreMax : undefined,
      };
      if (op === "externalItems") {
        if (!isDigits(args.listId)) return { error: "Invalid list id" };
        return {
          path: `/external/lists/${args.listId}/items`,
          params,
          ttl: TTL.listItems,
          needsKey: true,
        };
      }
      if (isDigits(args.listId)) {
        return {
          path: `/lists/${args.listId}/items`,
          params,
          ttl: TTL.listItems,
          needsKey: true,
        };
      }
      if (isSlug(args.username) && isSlug(args.listname)) {
        return {
          path: `/lists/${encodeURIComponent(args.username)}/${encodeURIComponent(args.listname)}/items`,
          params,
          ttl: TTL.listItems,
          needsKey: true,
        };
      }
      return { error: "Invalid list reference" };
    }

    case "externalLists":
      return {
        path: "/external/lists/user",
        params: {},
        ttl: TTL.lists,
        needsKey: true,
      };

    case "mediaInfo": {
      const type = MEDIA_TYPES.has(args.type) ? args.type : null;
      const provider = ID_PROVIDERS.has(args.provider) ? args.provider : "tmdb";
      if (!type) return { error: "Invalid media type" };
      const id = args.id;
      if (provider === "imdb" ? !isImdbId(id) : !isDigits(id)) {
        return { error: "Invalid media id" };
      }
      return {
        path: `/${provider}/${type}/${encodeURIComponent(id)}`,
        params: {},
        ttl: TTL.media,
        needsKey: true,
      };
    }

    case "ratingsBatch": {
      const type = args.type === "show" ? "show" : args.type === "movie" ? "movie" : null;
      const source = RATING_SOURCES.has(args.source) ? args.source : null;
      if (!type || !source) return { error: "Invalid rating request" };
      const ids = (Array.isArray(args.ids) ? args.ids : [])
        .map((id) => Number(id))
        .filter((id) => Number.isInteger(id) && id > 0)
        .slice(0, MAX_BATCH_IDS);
      if (!ids.length) return { error: "No ids" };
      return {
        path: `/rating/${type}/${source}`,
        params: {},
        method: "POST",
        body: { ids, provider: ID_PROVIDERS.has(args.provider) ? args.provider : "tmdb" },
        ttl: TTL.ratings,
        needsKey: true,
      };
    }

    // Batch companion of the single-title lookup: many ids, one request.
    case "mediaBatch": {
      const type = MEDIA_TYPES.has(args.type) ? args.type : null;
      const provider = ID_PROVIDERS.has(args.provider) ? args.provider : "tmdb";
      if (!type) return { error: "Invalid media type" };
      const ids = (Array.isArray(args.ids) ? args.ids : [])
        .map((id) => (provider === "imdb" ? String(id) : Number(id)))
        .filter((id) => (provider === "imdb" ? isImdbId(id) : isDigits(id)))
        .slice(0, MAX_MEDIA_BATCH_IDS);
      if (!ids.length) return { error: "No ids" };
      return {
        path: `/${provider}/${type}/`,
        params: {},
        method: "POST",
        body: { ids },
        ttl: TTL.ratings,
        needsKey: true,
      };
    }

    case "catalog": {
      const type = args.type === "show" ? "show" : args.type === "movie" ? "movie" : null;
      if (!type) return { error: "Invalid media type" };
      const params = {
        genre: cleanString(args.genre, 200) || undefined,
        genre_mode: args.genreMode === "and" ? "and" : args.genreMode === "or" ? "or" : undefined,
        country: cleanString(args.country, 40) || undefined,
        language: cleanString(args.language, 40) || undefined,
        score_min: isInt(args.scoreMin, 0, 100) ? args.scoreMin : undefined,
        score_max: isInt(args.scoreMax, 0, 100) ? args.scoreMax : undefined,
        released_from: isDate(args.releasedFrom) ? args.releasedFrom : undefined,
        released_to: isDate(args.releasedTo) ? args.releasedTo : undefined,
        year_min: isYear(args.yearMin) ? args.yearMin : undefined,
        year_max: isYear(args.yearMax) ? args.yearMax : undefined,
        runtime_min: isInt(args.runtimeMin, 0, 1000) ? args.runtimeMin : undefined,
        runtime_max: isInt(args.runtimeMax, 0, 1000) ? args.runtimeMax : undefined,
        sort: CATALOG_SORTS.has(args.sort) ? args.sort : undefined,
        sort_order: args.sortOrder === "asc" ? "asc" : args.sortOrder === "desc" ? "desc" : undefined,
        // `poster,ratings_all` returns every rating source with the row, which
        // is what lets the app filter by IMDb rating and votes locally.
        append_to_response: cleanString(args.append, 120) || undefined,
        limit: clampInt(args.limit, 1, 100, 40),
        cursor: cleanString(args.cursor, 200) || undefined,
      };
      return {
        path: `/catalog/${type}`,
        params,
        ttl: TTL.catalog,
        needsKey: true,
        catalog: true,
      };
    }

    case "genres":
      return {
        path: "/genres",
        params: { anime: args.anime ? 1 : undefined },
        ttl: TTL.genres,
        needsKey: true,
      };

    case "search": {
      const type = MEDIA_TYPES.has(args.type) ? args.type : "any";
      const query = cleanString(args.query, 120);
      if (!query) return { error: "Missing query" };
      return {
        path: `/search/${type}`,
        params: {
          query,
          limit: clampInt(args.limit, 1, 100, 40),
          year: isYear(args.year) ? args.year : undefined,
          limit_by_score: isInt(args.limitByScore, 0, 100) ? args.limitByScore : undefined,
          sort_by_score: args.sortByScore === true ? true : undefined,
        },
        ttl: TTL.search,
        needsKey: true,
      };
    }

    // Keyless: public lists are readable as plain JSON, no API key needed.
    case "publicList": {
      if (!isSlug(args.username) || !isSlug(args.listname)) {
        return { error: "Invalid list reference" };
      }
      return {
        url: `${SITE_BASE}/lists/${encodeURIComponent(args.username)}/${encodeURIComponent(args.listname)}/json`,
        params: {},
        ttl: TTL.listItems,
        needsKey: false,
        publicList: true,
      };
    }

    default:
      return { error: `Unknown op: ${String(op).slice(0, 40)}` };
  }
}

function buildUrl(request) {
  const base = request.url || `${API_BASE}${request.path}`;
  const params = sanitizeParams(request.params);
  if (request.needsKey && request.apiKey) params.apikey = request.apiKey;
  const query = new URLSearchParams(params).toString();
  return query ? `${base}?${query}` : base;
}

/**
 * Short, stable fingerprint of an API key.
 * The key itself never reaches the cache, but two accounts must never share
 * entries: a cached list, rating or catalog row belongs to the key that paid
 * for it.
 */
function keyFingerprint(apiKey) {
  const key = String(apiKey ?? "");
  if (!key) return "nokey";
  // eslint-disable-next-line global-require
  return require("crypto").createHash("sha256").update(key).digest("hex").slice(0, 16);
}

/** Stable cache key: never contains the API key, always identifies the account. */
function cacheKeyFor(request) {
  const params = sanitizeParams(request.params);
  const base = request.url || request.path;
  const body = request.body ? JSON.stringify(request.body) : "";
  const account = keyFingerprint(request.apiKey);
  return `${account} ${request.method || "GET"} ${base}?${new URLSearchParams(params).toString()}${body ? ` :: ${body}` : ""}`;
}

/**
 * Public list JSON → the same shape the API returns for list items, so the
 * renderer has a single code path.
 */
function shapePublicList(payload) {
  const rows = Array.isArray(payload) ? payload : [];
  const movies = [];
  const shows = [];
  rows.forEach((row, index) => {
    const id = Number(row?.id);
    if (!Number.isInteger(id) || id <= 0) return;
    const item = {
      id,
      rank: index + 1,
      adult: row?.adult ? 1 : 0,
      title: cleanString(row?.title, 200),
      imdb_id: isImdbId(row?.imdb_id) ? row.imdb_id : null,
      tvdb_id: isDigits(row?.tvdbid) ? Number(row.tvdbid) : null,
      ids: {
        tmdb: id,
        imdb: isImdbId(row?.imdb_id) ? row.imdb_id : null,
        tvdb: isDigits(row?.tvdbid) ? Number(row.tvdbid) : null,
        mdblist: null,
      },
      mediatype: row?.mediatype === "show" ? "show" : "movie",
      release_year: isYear(row?.release_year) ? Number(row.release_year) : null,
      ratings: null,
      poster: null,
      genres: null,
      description: null,
    };
    (item.mediatype === "show" ? shows : movies).push(item);
  });
  return { movies, shows, hasMore: false, source: "public-json" };
}

/** Merge movies + shows into one ordered list (rank first, then input order). */
function unifyItems(payload) {
  if (!payload || typeof payload !== "object") return { items: [], hasMore: false };
  const movies = Array.isArray(payload.movies) ? payload.movies : [];
  const shows = Array.isArray(payload.shows) ? payload.shows : [];
  if (!movies.length && !shows.length) {
    return { items: Array.isArray(payload) ? payload : [], hasMore: false };
  }
  const merged = [
    ...movies.map((item) => ({ item, mediatype: "movie" })),
    ...shows.map((item) => ({ item, mediatype: "show" })),
  ].map(({ item, mediatype }, index) => ({
    ...item,
    mediatype: item?.mediatype || mediatype,
    _order: Number.isFinite(Number(item?.rank)) ? Number(item.rank) : index + 1,
    _index: index,
  }));
  merged.sort((a, b) => a._order - b._order || a._index - b._index);
  return { items: merged, hasMore: payload.hasMore === true };
}

/** Ratings array → { imdb: { value, votes }, ... } keeping only real values. */
function ratingsBySource(ratings) {
  const out = {};
  for (const entry of Array.isArray(ratings) ? ratings : []) {
    const source = cleanString(entry?.source, 30).toLowerCase();
    if (!source) continue;
    const value = toNumber(entry?.value);
    const score = toNumber(entry?.score);
    const votes = toNumber(entry?.votes);
    if (value == null && score == null) continue;
    out[source] = { value, score, votes };
  }
  return out;
}

// ── Disk cache ───────────────────────────────────────────────────────────────
// Bumped to 2 so caches written by the build that misread the rate-limit
// headers (and therefore stored a bogus "quota spent" state) are discarded.

let _cacheFile = null;
let _cache = null;
let _flushTimer = null;

function cacheFile() {
  if (_cacheFile) return _cacheFile;
  try {
    // eslint-disable-next-line global-require
    const { app } = require("electron");
    _cacheFile = path.join(app.getPath("userData"), "mdblist-cache.json");
  } catch {
    _cacheFile = path.join(
      process.env.STREAMBERT_CACHE_DIR || require("os").tmpdir(),
      "streambert-mdblist-cache.json",
    );
  }
  return _cacheFile;
}

function readCache() {
  if (_cache) return _cache;
  try {
    const parsed = JSON.parse(fs.readFileSync(cacheFile(), "utf8"));
    _cache =
      parsed && parsed.v === CACHE_VERSION && parsed.entries
        ? parsed
        : { v: CACHE_VERSION, entries: {}, quota: null };
  } catch {
    _cache = { v: CACHE_VERSION, entries: {}, quota: null };
  }
  return _cache;
}

function scheduleFlush() {
  if (_flushTimer) return;
  _flushTimer = setTimeout(() => {
    _flushTimer = null;
    flushCache();
  }, CACHE_WRITE_DELAY_MS);
  if (typeof _flushTimer.unref === "function") _flushTimer.unref();
}

function flushCache() {
  try {
    const cache = readCache();
    const entries = Object.entries(cache.entries);
    if (entries.length > CACHE_MAX_ENTRIES) {
      entries.sort((a, b) => (b[1].ts || 0) - (a[1].ts || 0));
      cache.entries = Object.fromEntries(entries.slice(0, CACHE_MAX_ENTRIES));
    }
    fs.writeFileSync(cacheFile(), JSON.stringify(cache));
  } catch {
    /* cache is best-effort */
  }
}

function cacheGet(key, ttl, allowStale = false) {
  const entry = readCache().entries[key];
  if (!entry) return null;
  const age = Date.now() - (entry.ts || 0);
  if (age <= ttl) return { data: entry.data, stale: false };
  return allowStale ? { data: entry.data, stale: true } : null;
}

function cacheSet(key, data, ttl) {
  const cache = readCache();
  cache.entries[key] = { ts: Date.now(), ttl, data };
  scheduleFlush();
}

// ── Quota ────────────────────────────────────────────────────────────────────

/** null / undefined / "" are absent, not zero. */
function toNumber(value) {
  if (value === null || value === undefined || value === "") return null;
  const number = Number(value);
  return Number.isFinite(number) ? number : null;
}


function readQuota() {
  const quota = readCache().quota;
  if (!quota) return null;
  return { ...quota };
}

/** Header values are optional; a missing header is null, never 0. */
function headerNumber(headers, name) {
  const raw = headers?.get?.(name);
  if (raw === null || raw === undefined || raw === "") return null;
  const number = Number(raw);
  return Number.isFinite(number) ? number : null;
}

function resetToMs(reset) {
  const number = Number(reset);
  if (!Number.isFinite(number) || number <= 0) return null;
  return number > 1e12 ? number : number * 1000;
}

/**
 * Remember the rate-limit state. Headers are authoritative, the /user body is
 * the fallback (rate_limit / rate_limit_remaining / rate_limit_reset).
 * Nothing is written when neither source reports a value: an absent counter
 * must never be mistaken for "0 requests left".
 */
function writeQuota(headers, body) {
  const limit =
    headerNumber(headers, "x-ratelimit-limit") ??
    toNumber(body?.rate_limit ?? body?.api_requests);
  const remaining =
    headerNumber(headers, "x-ratelimit-remaining") ??
    toNumber(body?.rate_limit_remaining);
  const reset =
    headerNumber(headers, "x-ratelimit-reset") ?? toNumber(body?.rate_limit_reset);
  if (limit == null && remaining == null) return;

  const cache = readCache();
  cache.quota = {
    limit: limit ?? cache.quota?.limit ?? null,
    remaining: remaining ?? cache.quota?.remaining ?? null,
    reset: reset ?? cache.quota?.reset ?? null,
    ts: Date.now(),
  };
  scheduleFlush();
}

/** True only when a real counter says the daily quota is spent. */
function quotaExhausted() {
  const quota = readQuota();
  if (!quota) return false;
  if (quota.remaining == null || quota.limit == null || quota.limit <= 0) {
    return false;
  }
  const resetMs = resetToMs(quota.reset);
  if (resetMs && Date.now() > resetMs) return false;
  return quota.remaining <= 0;
}

function quotaSnapshot() {
  const quota = readQuota();
  if (!quota) {
    return {
      known: false,
      limit: null,
      remaining: null,
      reset: null,
      exhausted: false,
    };
  }
  const resetMs = resetToMs(quota.reset);
  const expired = Boolean(resetMs && Date.now() > resetMs);
  const counted = quota.limit != null && quota.limit > 0 && quota.remaining != null;
  return {
    known: true,
    limit: quota.limit,
    remaining: expired ? quota.limit : quota.remaining,
    reset: resetMs,
    exhausted: counted && !expired && quota.remaining <= 0,
  };
}

// ── HTTP ─────────────────────────────────────────────────────────────────────

async function fetchJson(url, { method = "GET", body = null, timeoutMs = DEFAULT_TIMEOUT_MS } = {}) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const response = await fetch(url, {
      method,
      headers: {
        Accept: "application/json",
        ...(body ? { "Content-Type": "application/json" } : {}),
      },
      body: body ? JSON.stringify(body) : undefined,
      signal: controller.signal,
    });
    const text = await response.text();
    let data = null;
    try {
      data = text ? JSON.parse(text) : null;
    } catch {
      data = null;
    }
    return { response, data, text };
  } finally {
    clearTimeout(timer);
  }
}

function errorMessage(data, text, status) {
  if (data && typeof data === "object") {
    const message = data.error || data.detail || data.message;
    const detail = data.detail && data.detail !== message ? data.detail : null;
    if (message) {
      const clean = cleanString(message, 200);
      return detail ? `${clean} — ${cleanString(detail, 200)}` : clean;
    }
  }
  return `MDBList ${status}`;
}

/**
 * Run one MDBList operation.
 * @returns {Promise<{ok: boolean, data?: any, cached?: boolean, stale?: boolean, error?: string, status?: number, retryAfter?: number, quota?: object}>}
 */
async function call(op, args = {}, apiKey = "") {
  const request = buildRequest(op, args || {});
  if (request.error) return { ok: false, error: request.error, status: 400 };

  const key = cleanString(apiKey, 120);
  if (request.needsKey && !key) {
    return { ok: false, error: "Missing MDBList API key", status: 401 };
  }
  request.apiKey = key;

  const cacheKey = cacheKeyFor(request);
  const cached = cacheGet(cacheKey, request.ttl);
  if (cached) {
    return { ok: true, data: cached.data, cached: true, quota: quotaSnapshot() };
  }

  // Out of daily quota: serve a stale copy when we have one, never burn a
  // request that is guaranteed to fail.
  if (request.needsKey && quotaExhausted()) {
    const stale = cacheGet(cacheKey, request.ttl, true);
    if (stale) {
      return { ok: true, data: stale.data, cached: true, stale: true, quota: quotaSnapshot() };
    }
    return {
      ok: false,
      error: "MDBList daily request limit reached",
      status: 429,
      quota: quotaSnapshot(),
    };
  }

  let result;
  try {
    result = await fetchJson(buildUrl(request), {
      method: request.method || "GET",
      body: request.body || null,
    });
  } catch (error) {
    const stale = cacheGet(cacheKey, request.ttl, true);
    if (stale) {
      return { ok: true, data: stale.data, cached: true, stale: true, quota: quotaSnapshot() };
    }
    return {
      ok: false,
      error:
        error?.name === "AbortError"
          ? "MDBList request timed out"
          : `MDBList unreachable: ${cleanString(error?.message, 120)}`,
      status: 0,
      quota: quotaSnapshot(),
    };
  }

  const { response, data, text } = result;
  if (request.needsKey) writeQuota(response.headers, data);

  if (response.status === 202) {
    // "Catalog is being built" – the caller retries after retry_after seconds.
    return {
      ok: false,
      error: "MDBList is building this catalog query",
      status: 202,
      retryAfter: clampInt(data?.retry_after, 1, 60, 5),
      quota: quotaSnapshot(),
    };
  }

  if (!response.ok) {
    const retryAfter = clampInt(response.headers.get?.("retry-after"), 1, 3600, 0);
    if (response.status === 429) {
      const stale = cacheGet(cacheKey, request.ttl, true);
      if (stale) {
        return { ok: true, data: stale.data, cached: true, stale: true, quota: quotaSnapshot() };
      }
    }
    const limit = Number(data?.limit);
    return {
      ok: false,
      error: errorMessage(data, text, response.status),
      status: response.status,
      retryAfter: retryAfter || undefined,
      catalogLimit: Number.isFinite(limit) ? limit : undefined,
      quota: quotaSnapshot(),
    };
  }

  let payload = data;
  if (request.publicList) {
    if (data && typeof data === "object" && !Array.isArray(data) && data.error) {
      return { ok: false, error: cleanString(data.error, 160), status: 403 };
    }
    payload = shapePublicList(data);
  } else if (op === "listItems" || op === "externalItems") {
    payload = { ...(data || {}), hasMore: response.headers.get?.("x-has-more") === "true" };
  }

  cacheSet(cacheKey, payload, request.ttl);
  return { ok: true, data: payload, cached: false, quota: quotaSnapshot() };
}

// ── IPC ──────────────────────────────────────────────────────────────────────

function register() {
  // eslint-disable-next-line global-require
  const { ipcMain } = require("electron");
  ipcMain.handle("mdblist-call", async (_event, payload = {}) => {
    const op = cleanString(payload?.op, 40);
    const args = payload?.args && typeof payload.args === "object" ? payload.args : {};
    const apiKey = cleanString(payload?.apiKey, 120);
    return call(op, args, apiKey);
  });
  ipcMain.handle("mdblist-quota", () => quotaSnapshot());
  ipcMain.handle("mdblist-clear-cache", () => {
    const cache = readCache();
    cache.entries = {};
    flushCache();
    return { ok: true };
  });
}

module.exports = {
  register,
  call,
  flushCache,
  quotaSnapshot,
  _internal: {
    API_BASE,
    SITE_BASE,
    TTL,
    MAX_BATCH_IDS,
    MAX_MEDIA_BATCH_IDS,
    buildRequest,
    buildUrl,
    cacheKeyFor,
    keyFingerprint,
    sanitizeParams,
    shapePublicList,
    unifyItems,
    ratingsBySource,
    quotaExhausted,
    readCache,
    cacheSet,
    cacheGet,
    setCacheFile: (file) => {
      _cacheFile = file;
      _cache = null;
    },
  },
};
