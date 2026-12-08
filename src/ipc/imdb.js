// ── IMDb GraphQL client (main process) ───────────────────────────────────────
// The renderer never talks to IMDb directly: this module owns the request
// shape, the disk cache and the failure handling, so a blocked, throttled or
// changed endpoint degrades to "no IMDb data" instead of breaking a page.
//
// Exports:
//   register()          – IPC handlers ("imdb-call", "imdb-clear-cache")
//   call(op, args)      – direct entry point (used by tests / debugging)
//   flushCache()
//   _internal           – pure helpers (validation, shaping, cache)
//
// Everything here is CommonJS on purpose: an asar cannot resolve ESM from
// src/utils (see test/packaging.test.mjs).

const fs = require("fs");
const path = require("path");

// The cached endpoint sits behind CloudFront, so repeated reads are cheap and
// never reach IMDb's origin; the live one is only tried when the cached one
// cannot answer.
const ENDPOINTS = [
  "https://caching.graphql.imdb.com/",
  "https://api.graphql.imdb.com/",
];

const CACHE_VERSION = 1;
const CACHE_MAX_ENTRIES = 400;
const CACHE_WRITE_DELAY_MS = 1500;
const DEFAULT_TIMEOUT_MS = 15000;
const MAX_FIRST = 50;
const DEFAULT_FIRST = 20;

// A recommendation list barely changes; a week of reuse costs one request.
const TTL = {
  moreLikeThis: 7 * 24 * 60 * 60 * 1000,
};

const HEADERS = {
  "Content-Type": "application/json",
  Accept: "application/graphql+json, application/json",
  "User-Agent":
    "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/141.0.0.0 Safari/537.36",
  // The edge answers 403 without this header.
  "x-imdb-client-name": "imdb-web-next",
};

// `first` is required by the schema; the node fields are the ones a card needs.
const MORE_LIKE_THIS_QUERY = `query MoreLikeThis($id: ID!, $first: Int!) {
  title(id: $id) {
    id
    moreLikeThisTitles(first: $first) {
      edges {
        node {
          id
          titleText { text }
          titleType { id text }
          releaseYear { year }
          ratingsSummary { aggregateRating voteCount }
          genres { genres { text } }
          primaryImage { url }
        }
      }
    }
  }
}`;

// ── Input validation ─────────────────────────────────────────────────────────

const isImdbId = (value) => /^tt\d{6,10}$/.test(String(value ?? ""));

function cleanString(value, max) {
  if (typeof value !== "string") return "";
  return value.replace(/\s+/g, " ").trim().slice(0, max);
}

function clampInt(value, min, max, fallback) {
  const number = Number(value);
  if (!Number.isFinite(number)) return fallback;
  return Math.min(max, Math.max(min, Math.trunc(number)));
}

function toNumber(value) {
  const number = Number(value);
  return Number.isFinite(number) ? number : null;
}

// ── Shaping ──────────────────────────────────────────────────────────────────

/**
 * Reduce an IMDb payload to the fields the app uses. Anything unexpected
 * (missing edges, malformed nodes) yields `null` so the caller can treat the
 * whole response as unusable instead of rendering half a list.
 */
function shapeMoreLikeThis(data) {
  const edges = data?.title?.moreLikeThisTitles?.edges;
  if (!Array.isArray(edges)) return null;

  const items = [];
  for (const edge of edges) {
    const node = edge?.node;
    const id = cleanString(node?.id, 20);
    if (!isImdbId(id)) continue;
    items.push({
      id,
      title: cleanString(node?.titleText?.text, 300),
      titleType: cleanString(node?.titleType?.id, 30),
      year: toNumber(node?.releaseYear?.year),
      rating: toNumber(node?.ratingsSummary?.aggregateRating),
      votes: toNumber(node?.ratingsSummary?.voteCount),
      genres: Array.isArray(node?.genres?.genres)
        ? node.genres.genres.map((genre) => cleanString(genre?.text, 40)).filter(Boolean)
        : [],
      image: cleanString(node?.primaryImage?.url, 500) || null,
    });
  }
  return { items };
}

// ── Disk cache ───────────────────────────────────────────────────────────────

let _cacheFile = null;
let _cache = null;
let _flushTimer = null;

function cacheFile() {
  if (_cacheFile) return _cacheFile;
  try {
    const { app } = require("electron");
    _cacheFile = path.join(app.getPath("userData"), "imdb-cache.json");
  } catch {
    _cacheFile = path.join(
      process.env.STREAMBERT_CACHE_DIR || require("os").tmpdir(),
      "streambert-imdb-cache.json",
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
        : { v: CACHE_VERSION, entries: {} };
  } catch {
    _cache = { v: CACHE_VERSION, entries: {} };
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

function cacheSet(key, data) {
  const cache = readCache();
  cache.entries[key] = { ts: Date.now(), data };
  scheduleFlush();
}

// ── HTTP ─────────────────────────────────────────────────────────────────────

async function postGraphql(endpoint, query, variables, timeoutMs = DEFAULT_TIMEOUT_MS) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const response = await fetch(endpoint, {
      method: "POST",
      headers: HEADERS,
      body: JSON.stringify({ query, variables }),
      signal: controller.signal,
    });
    const text = await response.text();
    let data = null;
    try {
      data = text ? JSON.parse(text) : null;
    } catch {
      data = null;
    }
    return { response, data };
  } finally {
    clearTimeout(timer);
  }
}

// ── Operations ───────────────────────────────────────────────────────────────

/**
 * Run one IMDb operation.
 * @returns {Promise<{ok: boolean, data?: object, cached?: boolean, stale?: boolean, error?: string, status?: number}>}
 */
async function call(op, args = {}) {
  if (op !== "moreLikeThis") {
    return { ok: false, error: `Unknown IMDb operation: ${cleanString(op, 40)}`, status: 400 };
  }

  const imdbId = cleanString(args?.imdbId, 20);
  if (!isImdbId(imdbId)) {
    return { ok: false, error: "Invalid IMDb id", status: 400 };
  }
  const first = clampInt(args?.first, 1, MAX_FIRST, DEFAULT_FIRST);

  const cacheKey = `moreLikeThis:${imdbId}:${first}`;
  const cached = cacheGet(cacheKey, TTL.moreLikeThis);
  if (cached) return { ok: true, data: cached.data, cached: true };

  let lastError = null;
  for (const endpoint of ENDPOINTS) {
    try {
      const { response, data } = await postGraphql(endpoint, MORE_LIKE_THIS_QUERY, {
        id: imdbId,
        first,
      });
      const payload = response.ok ? shapeMoreLikeThis(data?.data) : null;
      if (payload) {
        cacheSet(cacheKey, payload);
        return { ok: true, data: payload, cached: false };
      }
      const message = data?.errors?.[0]?.message || `IMDb ${response.status}`;
      lastError = cleanString(message, 200);
      // A rejected query is a schema problem: the other endpoint has the same
      // schema, so retrying it would only double the wait.
      if (response.status === 400) break;
    } catch (error) {
      lastError =
        error?.name === "AbortError"
          ? "IMDb request timed out"
          : cleanString(String(error?.message || error), 200);
    }
  }

  // Out of date but usable beats an empty shelf.
  const stale = cacheGet(cacheKey, TTL.moreLikeThis, true);
  if (stale) return { ok: true, data: stale.data, cached: true, stale: true };

  return { ok: false, error: lastError || "IMDb request failed", status: 502 };
}

// ── IPC ──────────────────────────────────────────────────────────────────────

function register() {
  const { ipcMain } = require("electron");
  ipcMain.handle("imdb-call", async (_event, payload = {}) =>
    call(cleanString(payload?.op, 40), payload?.args),
  );
  ipcMain.handle("imdb-clear-cache", () => {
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
  _internal: {
    ENDPOINTS,
    HEADERS,
    TTL,
    MAX_FIRST,
    DEFAULT_FIRST,
    MORE_LIKE_THIS_QUERY,
    isImdbId,
    clampInt,
    shapeMoreLikeThis,
    readCache,
    cacheGet,
    cacheSet,
    setCacheFile: (file) => {
      _cacheFile = file;
      _cache = null;
    },
  },
};
