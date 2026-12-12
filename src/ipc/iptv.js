// NgoLiveTV's public channel guide. Playback stays in its documented embed.
const catalog = require("./iptvCatalog");
const { BASE, isSourceId, normalizeSources, normalizeChannels, createLanguageIndex } = catalog;

const TTL_MS = 10 * 60_000;
const LANGUAGE_TTL_MS = 24 * 60 * 60_000;
const LANGUAGE_RETRY_MS = 5 * 60_000;
const CATALOG_LIMIT = 3 * 1024 * 1024;
const LANGUAGE_LIMIT = 16 * 1024 * 1024;

async function getJson(fetchImpl, url, maxBytes, timeout = 8_000) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeout);
  try {
    const response = await fetchImpl(url, {
      headers: { Accept: "application/json" },
      redirect: "error",
      credentials: "omit",
      signal: controller.signal,
    });
    if (!response.ok || !response.body || Number(response.headers.get("content-length")) > maxBytes) {
      throw new Error("Directory request failed");
    }
    const reader = response.body.getReader();
    const chunks = [];
    let bytes = 0;
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      bytes += value.byteLength;
      if (bytes > maxBytes) throw new Error("Directory response too large");
      chunks.push(value);
    }
    return JSON.parse(Buffer.concat(chunks, bytes).toString("utf8"));
  } finally {
    clearTimeout(timer);
    controller.abort();
  }
}

/**
 * The optional IPTV-org metadata lookup, shared by every consumer so the
 * (large) directory is downloaded once a day at most.
 */
function createLanguageLookup({ fetchImpl = globalThis.fetch, now = Date.now } = {}) {
  let languageIndex;
  let nextRefresh = 0;
  let loadingIndex;

  async function get() {
    if (loadingIndex) return loadingIndex;
    if (now() < nextRefresh) return languageIndex;
    const metadata = "https://iptv-org.github.io/api";
    loadingIndex = Promise.all([
      getJson(fetchImpl, `${metadata}/channels.json`, LANGUAGE_LIMIT, 12_000),
      getJson(fetchImpl, `${metadata}/feeds.json`, LANGUAGE_LIMIT, 12_000),
    ]).then(([rows, feeds]) => {
      languageIndex = createLanguageIndex(rows, feeds);
      nextRefresh = now() + LANGUAGE_TTL_MS;
      return languageIndex;
    }).catch(() => {
      nextRefresh = now() + LANGUAGE_RETRY_MS;
      return languageIndex;
    }).finally(() => { loadingIndex = null; });
    return loadingIndex;
  }

  return { get };
}

const sharedLookup = createLanguageLookup();

/**
 * Audio languages for rows that carry none, from the IPTV-org station/feed
 * metadata. This lookup never delays a guide and never fetches stream URLs;
 * only a station that matches unambiguously contributes a tag.
 */
async function languagesForRows(rows) {
  const pending = (rows || []).filter((row) => row && !row.languages?.length);
  if (!pending.length) return {};
  const lookup = await sharedLookup.get();
  if (!lookup) return {};
  const out = {};
  for (const row of pending) {
    const codes = lookup(row);
    if (codes.length) out[row.key] = codes;
  }
  return out;
}

function createDirectory({ fetchImpl = globalThis.fetch, now = Date.now } = {}) {
  const cache = new Map();
  const pending = new Map();
  const languageLookup = createLanguageLookup({ fetchImpl, now });

  function cached(key, load) {
    if (pending.has(key)) return pending.get(key);
    const entry = cache.get(key);
    if (entry && entry.expires > now()) return Promise.resolve(entry.value);
    if (pending.size >= 6) return Promise.reject(new Error("Directory busy"));
    const task = Promise.resolve().then(load).then((value) => {
      cache.delete(key);
      cache.set(key, { value, expires: now() + TTL_MS });
      if (cache.size > 12) cache.delete(cache.keys().next().value);
      return value;
    }).finally(() => pending.delete(key));
    pending.set(key, task);
    return task;
  }

  const sources = () => cached("sources", async () => normalizeSources(
    await getJson(fetchImpl, `${BASE}/api/sources`, CATALOG_LIMIT),
  ));

  async function channels(id) {
    if (!isSourceId(id)) throw new Error("Invalid playlist ID");
    const { sources: known, defaultId } = await sources();
    if (!known.some((source) => source.id === id)) throw new Error("Unknown playlist");
    return cached(`channels:${id}`, async () => {
      const url = new URL("/api/channels", BASE);
      url.searchParams.set("source", id);
      return { channels: normalizeChannels(await getJson(fetchImpl, url.href, CATALOG_LIMIT), id, defaultId) };
    });
  }

  // This optional lookup never delays the channel guide and never fetches
  // stream URLs. Only a successfully matched station/feed contributes a tag.
  async function languages(id) {
    const { channels: rows } = await channels(id);
    if (rows.every((row) => row.languages.length > 0)) return { languages: {} };
    const lookup = await languageLookup.get();
    if (!lookup) return { languages: {}, incomplete: true };
    return { languages: Object.fromEntries(rows.flatMap((row) => {
      if (row.languages.length) return [];
      const codes = lookup(row);
      return codes.length ? [[row.key, codes]] : [];
    })) };
  }

  return { sources, channels, languages };
}

function register(ipcMain, getMainWindow) {
  const directory = createDirectory();
  for (const [channel, load] of Object.entries({
    "iptv-sources": () => directory.sources(),
    "iptv-channels": directory.channels,
    "iptv-languages": directory.languages,
  })) {
    ipcMain.handle(channel, async (event, id) => {
      const wc = getMainWindow()?.webContents;
      if (!wc || event.sender !== wc || !event.senderFrame || event.senderFrame !== wc.mainFrame) return { ok: false };
      try {
        return { ok: true, ...await load(id) };
      } catch {
        return { ok: false };
      }
    });
  }
}

module.exports = { ...catalog, createDirectory, createLanguageLookup, languagesForRows, register };
