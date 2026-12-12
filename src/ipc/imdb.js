// ── IMDb GraphQL client (main process) ───────────────────────────────────────
// The renderer never talks to IMDb directly: this module owns the request
// shape, the headers, the pacing, the disk cache and the failure handling, so a
// blocked, throttled or changed endpoint degrades to "no IMDb data" instead of
// breaking a page.
//
// Measured against the live endpoint (see docs/PRODUCT_ANALYSIS_REPORT.md
// §11.8): `x-imdb-client-name` is the only header the edge actually requires
// (403 without it, 200 with it, with or without Origin/Referer), a burst of 12
// requests is not throttled, and introspection is disabled on both endpoints.
// The remaining browser headers and the pacing below are cheap insurance
// against that edge tightening, not a fix for an observed failure.
//
// Exports:
//   register()          – IPC handlers ("imdb-call", "imdb-clear-cache")
//   call(op, args)      – direct entry point (used by tests / debugging)
//   flushCache()
//   _internal           – pure helpers (validation, shaping, cache, pacing)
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

const CACHE_VERSION = 2;
const CACHE_MAX_ENTRIES = 600;
const CACHE_WRITE_DELAY_MS = 1500;
const DEFAULT_TIMEOUT_MS = 15000;
// Requests are sent one at a time, at least this far apart.
const MIN_GAP_MS = 450;
// After a 403 the endpoint is skipped for this long: hammering a blocked edge
// is what turns a temporary block into a long one.
const BLOCK_MS = 10 * 60 * 1000;

const TTL = {
  moreLikeThis: 7 * 24 * 60 * 60 * 1000,
  title: 7 * 24 * 60 * 60 * 1000,
  chart: 24 * 60 * 60 * 1000,
  list: 24 * 60 * 60 * 1000,
  search: 60 * 60 * 1000,
};

const HEADERS = {
  "Content-Type": "application/json",
  Accept: "application/graphql+json, application/json",
  "Accept-Language": "en-US,en;q=0.9",
  Origin: "https://www.imdb.com",
  Referer: "https://www.imdb.com/",
  "User-Agent":
    "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/141.0.0.0 Safari/537.36",
  // The one header the edge enforces.
  "x-imdb-client-name": "imdb-web-next-localized",
  "x-imdb-user-country": "US",
  "x-imdb-user-language": "en-US",
};

const CHART_TYPES = new Set([
  "TOP_RATED_MOVIES",
  "TOP_RATED_TV_SHOWS",
  "MOST_POPULAR_MOVIES",
  "MOST_POPULAR_TV_SHOWS",
  "LOWEST_RATED_MOVIES",
  "TOP_RATED_ENGLISH_MOVIES",
  "TOP_RATED_INDIAN_MOVIES",
  "TOP_RATED_TAMIL_MOVIES",
  "TOP_RATED_TELUGU_MOVIES",
  "TOP_RATED_MALAYALAM_MOVIES",
]);

// Node fields every list-like payload shares.
const TITLE_NODE = `id
  titleText { text }
  titleType { id }
  releaseYear { year }
  ratingsSummary { aggregateRating voteCount }
  primaryImage { url }
  genres { genres { text } }`;

const QUERIES = {
  // `first` is required by the schema.
  moreLikeThis: `query MoreLikeThis($id: ID!, $first: Int!) {
  title(id: $id) {
    id
    moreLikeThisTitles(first: $first) {
      edges { node { ${TITLE_NODE} } }
    }
  }
}`,
  title: `query TitleFacts($id: ID!) {
  title(id: $id) {
    id
    titleText { text }
    titleType { id text }
    releaseYear { year endYear }
    runtime { seconds }
    ratingsSummary { aggregateRating voteCount }
    metacritic { metascore { score reviewCount } }
    certificate { rating country { text } }
    genres { genres { text } }
    keywords(first: 12) { edges { node { text } } }
    spokenLanguages { spokenLanguages { text } }
    countriesOfOrigin { countries { text } }
    productionStatus { currentProductionStage { text } }
    plot { plotText { plainText } }
    awardNominations(first: 1) { total }
  }
}`,
  chart: `query Chart($chartType: ChartTitleType!, $first: Int!) {
  chartTitles(chart: { chartType: $chartType }, first: $first) {
    total
    edges {
      currentRank
      node { ${TITLE_NODE} }
    }
  }
}`,
  list: `query PublicTitleList($id: ID!, $first: Int!, $after: String) {
  list(id: $id) {
    id
    name { originalText }
    titleListItemSearch(first: $first, after: $after) {
      total
      pageInfo { hasNextPage endCursor }
      edges { title { ${TITLE_NODE} } }
    }
  }
}`,
  search: `query TitleSearch($term: String!, $first: Int!) {
  mainSearch(first: $first, options: { searchTerm: $term, type: TITLE }) {
    edges {
      node {
        entity {
          ... on Title { ${TITLE_NODE} }
        }
      }
    }
  }
}`,
};

// ── Input validation ─────────────────────────────────────────────────────────

const isImdbId = (value) => /^tt\d{6,10}$/.test(String(value ?? ""));
const isListId = (value) => /^ls\d{6,12}$/.test(String(value ?? ""));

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
  // `Number(null)` is 0, which would turn "no rating" into a zero rating.
  if (value === null || value === undefined || value === "") return null;
  const number = Number(value);
  return Number.isFinite(number) ? number : null;
}

const textList = (value, max = 40) =>
  Array.isArray(value)
    ? value.map((entry) => cleanString(entry?.text, max)).filter(Boolean)
    : [];

/** One title node, reduced to what the app reads. */
function shapeTitleNode(node) {
  const id = cleanString(node?.id, 20);
  if (!isImdbId(id)) return null;
  return {
    id,
    title: cleanString(node?.titleText?.text, 300),
    titleType: cleanString(node?.titleType?.id, 30),
    year: toNumber(node?.releaseYear?.year),
    rating: toNumber(node?.ratingsSummary?.aggregateRating),
    votes: toNumber(node?.ratingsSummary?.voteCount),
    genres: textList(node?.genres?.genres),
    image: cleanString(node?.primaryImage?.url, 500) || null,
  };
}

const shapeNodes = (nodes) =>
  (Array.isArray(nodes) ? nodes : []).map(shapeTitleNode).filter(Boolean);

// ── Shaping ──────────────────────────────────────────────────────────────────
// Each shaper returns `null` for an unusable payload, so the caller can treat
// the whole response as failed instead of rendering half a list.

function shapeMoreLikeThis(data) {
  const edges = data?.title?.moreLikeThisTitles?.edges;
  if (!Array.isArray(edges)) return null;
  return { items: shapeNodes(edges.map((edge) => edge?.node)) };
}

function shapeTitle(data) {
  const title = data?.title;
  if (!title || !isImdbId(title.id)) return null;
  return {
    id: title.id,
    title: cleanString(title.titleText?.text, 300),
    titleType: cleanString(title.titleType?.id, 30),
    year: toNumber(title.releaseYear?.year),
    endYear: toNumber(title.releaseYear?.endYear),
    runtimeMinutes:
      title.runtime?.seconds == null
        ? null
        : Math.round(Number(title.runtime.seconds) / 60),
    rating: toNumber(title.ratingsSummary?.aggregateRating),
    votes: toNumber(title.ratingsSummary?.voteCount),
    metacritic: toNumber(title.metacritic?.metascore?.score),
    metacriticReviews: toNumber(title.metacritic?.metascore?.reviewCount),
    certificate: cleanString(title.certificate?.rating, 20) || null,
    certificateCountry: cleanString(title.certificate?.country?.text, 60) || null,
    genres: textList(title.genres?.genres),
    keywords: (Array.isArray(title.keywords?.edges) ? title.keywords.edges : [])
      .map((edge) => cleanString(edge?.node?.text, 60))
      .filter(Boolean),
    languages: textList(title.spokenLanguages?.spokenLanguages, 60),
    countries: textList(title.countriesOfOrigin?.countries, 60),
    productionStatus:
      cleanString(title.productionStatus?.currentProductionStage?.text, 60) || null,
    plot: cleanString(title.plot?.plotText?.plainText, 2000) || null,
    awardNominations: toNumber(title.awardNominations?.total),
  };
}

function shapeChart(data) {
  const chart = data?.chartTitles;
  if (!chart || !Array.isArray(chart.edges)) return null;
  return {
    total: toNumber(chart.total),
    items: chart.edges
      .map((edge) => {
        const node = shapeTitleNode(edge?.node);
        return node ? { ...node, rank: toNumber(edge?.currentRank) } : null;
      })
      .filter(Boolean),
  };
}

function shapeList(data) {
  const list = data?.list;
  const search = list?.titleListItemSearch;
  if (!list || !search || !Array.isArray(search.edges)) return null;
  return {
    id: cleanString(list.id, 20),
    name: cleanString(list.name?.originalText, 200) || null,
    total: toNumber(search.total),
    hasNextPage: Boolean(search.pageInfo?.hasNextPage),
    endCursor: cleanString(search.pageInfo?.endCursor, 2000) || null,
    items: shapeNodes(search.edges.map((edge) => edge?.title)),
  };
}

function shapeSearch(data) {
  const search = data?.mainSearch;
  if (!search || !Array.isArray(search.edges)) return null;
  return {
    items: shapeNodes(search.edges.map((edge) => edge?.node?.entity)),
  };
}

const OPS = {
  moreLikeThis: { shape: shapeMoreLikeThis, ttl: TTL.moreLikeThis },
  title: { shape: shapeTitle, ttl: TTL.title },
  chart: { shape: shapeChart, ttl: TTL.chart },
  list: { shape: shapeList, ttl: TTL.list },
  search: { shape: shapeSearch, ttl: TTL.search },
};

/**
 * Validate an operation and build its variables plus cache key.
 * @returns {{variables: object, cacheKey: string}|{error: string}}
 */
function buildRequest(op, args = {}) {
  switch (op) {
    case "moreLikeThis": {
      const id = cleanString(args?.imdbId, 20);
      if (!isImdbId(id)) return { error: "Invalid IMDb id" };
      const first = clampInt(args?.first, 1, 50, 20);
      return { variables: { id, first }, cacheKey: `moreLikeThis:${id}:${first}` };
    }
    case "title": {
      const id = cleanString(args?.imdbId, 20);
      if (!isImdbId(id)) return { error: "Invalid IMDb id" };
      return { variables: { id }, cacheKey: `title:${id}` };
    }
    case "chart": {
      const chartType = cleanString(args?.chartType, 40);
      if (!CHART_TYPES.has(chartType)) return { error: "Unknown chart type" };
      const first = clampInt(args?.first, 1, 250, 25);
      return { variables: { chartType, first }, cacheKey: `chart:${chartType}:${first}` };
    }
    case "list": {
      const id = cleanString(args?.listId, 20);
      if (!isListId(id)) return { error: "Invalid IMDb list id" };
      const first = clampInt(args?.first, 1, 100, 50);
      const after = cleanString(args?.after, 2000);
      return {
        variables: { id, first, after: after || null },
        cacheKey: `list:${id}:${first}:${after}`,
      };
    }
    case "search": {
      const term = cleanString(args?.term, 120);
      if (term.length < 2) return { error: "Search term too short" };
      const first = clampInt(args?.first, 1, 50, 20);
      return { variables: { term, first }, cacheKey: `search:${term.toLowerCase()}:${first}` };
    }
    default:
      return { error: `Unknown IMDb operation: ${cleanString(op, 40)}` };
  }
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

// ── Pacing and endpoint state ────────────────────────────────────────────────

let _chain = Promise.resolve();
let _lastAt = 0;
const _blockedUntil = new Map();

const isBlocked = (endpoint) => {
  const until = _blockedUntil.get(endpoint);
  return until ? Date.now() < until : false;
};

const blockEndpoint = (endpoint) => _blockedUntil.set(endpoint, Date.now() + BLOCK_MS);

/** Run one request at a time, at least `MIN_GAP_MS` apart. */
function enqueue(task) {
  const run = _chain.then(async () => {
    const wait = _lastAt + MIN_GAP_MS - Date.now();
    if (wait > 0) await new Promise((resolve) => setTimeout(resolve, wait));
    try {
      return await task();
    } finally {
      _lastAt = Date.now();
    }
  });
  _chain = run.catch(() => {});
  return run;
}

// ── HTTP ─────────────────────────────────────────────────────────────────────

/**
 * Electron's `net.fetch` speaks through Chromium's own network stack, so the
 * connection looks like the browser's; plain `fetch` is the fallback outside
 * Electron (tests, tooling).
 */
function resolveFetch() {
  try {
    const { net } = require("electron");
    if (net && typeof net.fetch === "function") return net.fetch.bind(net);
  } catch {
    /* not running inside Electron */
  }
  return globalThis.fetch;
}

async function postGraphql(endpoint, query, variables, timeoutMs = DEFAULT_TIMEOUT_MS) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const response = await resolveFetch()(endpoint, {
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
  const spec = OPS[op];
  if (!spec) {
    return { ok: false, error: `Unknown IMDb operation: ${cleanString(op, 40)}`, status: 400 };
  }
  const request = buildRequest(op, args);
  if (request.error) return { ok: false, error: request.error, status: 400 };

  const cached = cacheGet(request.cacheKey, spec.ttl);
  if (cached) return { ok: true, data: cached.data, cached: true };

  let lastError = null;
  for (const endpoint of ENDPOINTS) {
    if (isBlocked(endpoint)) {
      lastError = "IMDb endpoint temporarily unavailable";
      continue;
    }
    try {
      const { response, data } = await enqueue(() =>
        postGraphql(endpoint, QUERIES[op], request.variables),
      );
      if (response.status === 403) {
        // The edge refused this client: back off instead of retrying.
        blockEndpoint(endpoint);
        lastError = "IMDb refused the request (403)";
        continue;
      }
      const payload = response.ok ? spec.shape(data?.data) : null;
      if (payload) {
        cacheSet(request.cacheKey, payload);
        return { ok: true, data: payload, cached: false };
      }
      lastError = cleanString(data?.errors?.[0]?.message || `IMDb ${response.status}`, 200);
      // A rejected query, or a domain error ("not a Titles list"), is not fixed
      // by the other endpoint: both share one schema and one dataset.
      if (response.status === 400 || data?.errors?.length) break;
    } catch (error) {
      lastError =
        error?.name === "AbortError"
          ? "IMDb request timed out"
          : cleanString(String(error?.message || error), 200);
    }
  }

  // Out of date but usable beats an empty shelf.
  const stale = cacheGet(request.cacheKey, spec.ttl, true);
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
    CHART_TYPES,
    QUERIES,
    OPS: Object.keys(OPS),
    MIN_GAP_MS,
    BLOCK_MS,
    isImdbId,
    isListId,
    clampInt,
    cleanString,
    buildRequest,
    shapeTitleNode,
    shapeMoreLikeThis,
    shapeTitle,
    shapeChart,
    shapeList,
    shapeSearch,
    readCache,
    cacheGet,
    cacheSet,
    isBlocked,
    blockEndpoint,
    setCacheFile: (file) => {
      _cacheFile = file;
      _cache = null;
    },
    reset: () => {
      _blockedUntil.clear();
      _chain = Promise.resolve();
      _lastAt = 0;
    },
  },
};
