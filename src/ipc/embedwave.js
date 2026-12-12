// ── EmbedWave / nxsha native source resolver ─────────────────────────────────
// `embedwave.cc` is a wrapper whose only job is to build one
// `web.nxsha.app` iframe, and its player picks `sources[0]` after a
// language-only sort (so a 360p file can win). The real provider exposes an
// open, decryptable API, so this module owns the source list instead:
//
//   GET /api/servers   -> the provider catalog for a title
//   GET /api/sources   -> the files one provider offers for that title
//
// Payloads travel AES-256-CBC encrypted (CryptoJS "Salted__" envelope, MD5
// KDF, base64url without padding) in a `q` query parameter. The key stays in
// the main process: the renderer never sees crypto, and every stream URL is
// validated with the SSRF guard before it reaches playback.
//
// Evidence and endpoint shapes: docs/EMBEDWAVE_NXHSA_PLAN.md (2026-12-11).

"use strict";

const crypto = require("crypto");
const { assertPublicUrl, USER_AGENT } = require("./arabicHttp");
const { createCache } = require("./arabicCache");

const BASE = "https://web.nxsha.app";
/** Key shipped by the provider's bundle; refreshed from the bundle when it rotates. */
const SHIPPED_KEY =
  "38c8cd65d781936f4b9fe1fd985234fd7335699855051abf76ea3493bcfc0120";
/** Chunk that carries the key today; the bundle is also scanned when it moves. */
const KNOWN_KEY_CHUNK = "/_next/static/chunks/197496yk8t8dn.js";
const KEY_PATTERN = /(?:let|const|var)\s+\w+\s*=\s*"([0-9a-f]{64})"/;

const MAX_BODY_BYTES = 2 * 1024 * 1024;
const MAX_CHUNK_BYTES = 1024 * 1024;
const MAX_CHUNKS = 8;
const KEY_FETCH_TIMEOUT_MS = 2000;
const KEY_FETCH_BUDGET_MS = 6000;
const CATALOG_TIMEOUT_MS = 4000;
const PROVIDER_TIMEOUT_MS = 4000;
/** A provider the user picked by hand may be slow; the sweep keeps its 4 s. */
const EXPLICIT_TIMEOUT_MS = 10000;
const PROBE_TIMEOUT_MS = 3000;
const BUDGET_MS = 6000;
const CONCURRENCY = 6;
const COOLDOWN_MS = 10 * 60 * 1000;
const KEY_TTL_MS = 24 * 60 * 60 * 1000;
const EWMA_ALPHA = 0.3;
const EWMA_START_MS = 1500;
const MAX_QUALITIES = 8;
/** Candidates verified per round; the best-ranked one that passes wins. */
const VERIFY_ROUNDS = [3, 2];
/** A subtitle list that is slower than this cannot delay playback. */
const SUBTITLE_BUDGET_MS = 2000;
const MAX_MISS_ENTRIES = 400;

/** Per-provider stream headers. Everything else is probed at resolve time. */
const HEADER_POLICY = {
  // VERIFIED 2026-12-11: 403 without a referer, 200 with this one, 403 with a
  // foreign one.
  castle: { Referer: `${BASE}/`, Origin: BASE },
  // VERIFIED 2026-12-11: its MP4 host answers `Access-Control-Allow-Origin: *`
  // and needs no referer.
  mahalala: {},
};
/** Used once when a stream refuses the first attempt (acceptance criterion 5). */
const FALLBACK_POLICY = { Referer: `${BASE}/`, Origin: BASE };

/** Local embeds the provider's own client appends: third-party iframes. */
const LOCAL_EMBED = /^em-/i;
/** Cookie-gated provider (the API answers `febbox_cookie_required`). */
const COOKIE_GATED = "showbox-online";

const RESOLUTION_RANK = { 2160: 5, 1080: 4, 720: 3, 480: 2, 360: 1 };
const TAG_TIERS = { BluRay: 6, "WEB-DL": 5, HDR: 4, HEVC: 3, "10Bit": 2 };
const TAG_RULES = [
  ["BluRay", /(?:^|[^a-z])blu-?ray(?:[^a-z]|$)/i],
  ["WEB-DL", /(?:^|[^a-z])web-?dl(?:[^a-z]|$)/i],
  ["HDR", /(?:^|[^a-z])hdr(?:[^a-z]|$)/i],
  ["HEVC", /(?:^|[^a-z])hevc(?:[^a-z]|$)/i],
  ["10Bit", /(?:^|[^a-z])10-?bit(?:[^a-z]|$)/i],
  ["x264", /(?:^|[^a-z])x264(?:[^a-z]|$)/i],
  ["x265", /(?:^|[^a-z])x265(?:[^a-z]|$)/i],
  // a subtitle marker, never an audio match
  ["VOSTFR", /(?:^|[^a-z])vostfr(?:[^a-z]|$)/i],
];

const LANGUAGE_NAMES = new Set([
  "english", "hindi", "korean", "japanese", "chinese", "arabic", "french",
  "german", "spanish", "italian", "portuguese", "russian", "turkish", "thai",
  "vietnamese", "indonesian", "tamil", "telugu", "malayalam", "bengali",
  "punjabi", "marathi", "persian", "hebrew", "greek", "dutch", "polish",
  "swedish", "danish", "norwegian", "finnish", "czech", "hungarian",
  "romanian", "ukrainian", "tagalog", "malay",
]);
const ISO_TO_NAME = {
  en: "english", hi: "hindi", ko: "korean", ja: "japanese", zh: "chinese",
  ar: "arabic", fr: "french", de: "german", es: "spanish", it: "italian",
  pt: "portuguese", ru: "russian", tr: "turkish", th: "thai", vi: "vietnamese",
  id: "indonesian", ta: "tamil", te: "telugu", ml: "malayalam", bn: "bengali",
  pa: "punjabi", mr: "marathi", fa: "persian", he: "hebrew", el: "greek",
  nl: "dutch", pl: "polish", sv: "swedish", da: "danish", no: "norwegian",
  fi: "finnish", cs: "czech", hu: "hungarian", ro: "romanian", uk: "ukrainian",
  tl: "tagalog", ms: "malay",
};

/** Landing pages that need the provider's own second hop (hubcloud & co). */
const PAGE_HOSTS =
  /(?:^|\.)(?:hubcloud\.[a-z]+|hubdrive\.[a-z]+|pixeldrain\.[a-z]+|gdrive\.[a-z]+|drive\.google\.com|terabox\.[a-z]+|1fichier\.com|mediafire\.com|mega\.nz|dropbox\.com)$/i;
const MEDIA_EXT = /\.(?:mp4|mkv|m3u8|mpd|webm|mov|avi|m4v|ts)$/i;
const UNPLAYABLE_EXT = /\.(?:mkv|avi|wmv|flv)$/i;
const PLAYABLE_TYPES = new Set(["mp4", "hls", "m3u8", "webm"]);
const SIGNED_QUERY = /[?&](?:expires|signature|key-pair-id|token|auth|key)=/i;

// ── Crypto ───────────────────────────────────────────────────────────────────

/** CryptoJS/OpenSSL EVP_BytesToKey: MD5-chained key + IV from a passphrase. */
function kdf(passphrase, salt) {
  let derived = Buffer.alloc(0);
  let block = Buffer.alloc(0);
  const secret = Buffer.from(String(passphrase), "utf8");
  while (derived.length < 48) {
    block = crypto
      .createHash("md5")
      .update(Buffer.concat([block, secret, salt]))
      .digest();
    derived = Buffer.concat([derived, block]);
  }
  return { key: derived.subarray(0, 32), iv: derived.subarray(32, 48) };
}

function encrypt(payload, passphrase) {
  const salt = crypto.randomBytes(8);
  const { key, iv } = kdf(passphrase, salt);
  const cipher = crypto.createCipheriv("aes-256-cbc", key, iv);
  const body = Buffer.concat([
    cipher.update(JSON.stringify(payload), "utf8"),
    cipher.final(),
  ]);
  return Buffer.concat([Buffer.from("Salted__", "utf8"), salt, body])
    .toString("base64")
    .replace(/\+/g, "-")
    .replace(/\//g, "_")
    .replace(/=+$/, "");
}

function decrypt(value, passphrase) {
  const raw = Buffer.from(
    String(value).replace(/-/g, "+").replace(/_/g, "/"),
    "base64",
  );
  if (raw.length < 17 || raw.subarray(0, 8).toString("utf8") !== "Salted__") {
    throw new Error("not an encrypted payload");
  }
  const { key, iv } = kdf(passphrase, raw.subarray(8, 16));
  const decipher = crypto.createDecipheriv("aes-256-cbc", key, iv);
  const text = Buffer.concat([
    decipher.update(raw.subarray(16)),
    decipher.final(),
  ]).toString("utf8");
  return JSON.parse(text);
}

// ── Label vocabulary ─────────────────────────────────────────────────────────

/** A segment that names a subtitle language ("Arabic sub", "VOSTFR") carries no audio. */
const SUBTITLE_MARKER =
  /(?:^|[^a-z])(?:sub|subs|subtitle|subtitles|vostfr|softsub|hardsub|cc)(?:[^a-z]|$)/i;

function extractAudio(text) {
  const found = new Set();
  const raw = String(text);

  for (const match of raw.matchAll(/\[([^\]]{1,24})\]/g)) {
    const token = match[1].trim().toLowerCase();
    if (!token || SUBTITLE_MARKER.test(token)) continue;
    if (token === "ost") found.add("original");
    else if (/^multi/.test(token)) found.add("multi");
    else if (LANGUAGE_NAMES.has(token)) found.add(token);
    else if (ISO_TO_NAME[token]) found.add(ISO_TO_NAME[token]);
  }

  for (const segment of raw.split(/[|\u00b7:•,/]+|\s-\s/)) {
    const lower = segment.toLowerCase();
    if (/original\s*audio/.test(lower)) found.add("original");
    if (/(?:^|[^a-z])ost(?:[^a-z]|$)/.test(lower)) found.add("original");
    if (/(?:^|[^a-z])multi(?:[-\s]?lang)?(?:[^a-z]|$)/.test(lower)) found.add("multi");
    if (SUBTITLE_MARKER.test(lower)) continue;
    for (const word of lower.split(/[^a-z]+/)) {
      if (LANGUAGE_NAMES.has(word)) found.add(word);
    }
  }
  return [...found];
}

function extractTags(text) {
  return TAG_RULES.filter(([, pattern]) => pattern.test(text)).map(([name]) => name);
}

/**
 * Read what a provider label carries: resolution, file size, audio languages
 * and release tags. Labels are free text, so every field is optional.
 * @param {string} label
 * @returns {{resolution: number|null, sizeGB: number|null, audio: string[], tags: string[]}}
 */
function parseLabel(label) {
  const text = String(label ?? "");

  let resolution = null;
  const explicit = text.match(/(\d{3,4})\s*p(?![a-z0-9])/i);
  if (explicit) {
    const value = Number(explicit[1]);
    if (value >= 240 && value <= 4320) resolution = value;
  }
  if (resolution == null) {
    if (/(?:^|[^a-z0-9])4k(?:[^a-z0-9]|$)/i.test(text) || /\buhd\b/i.test(text)) {
      resolution = 2160;
    } else if (/\bfhd\b/i.test(text)) resolution = 1080;
    else if (/(?:^|[^a-z0-9])hd(?:[^a-z0-9]|$)/i.test(text)) resolution = 720;
    else if (/(?:^|[^a-z0-9])sd(?:[^a-z0-9]|$)/i.test(text)) resolution = 480;
  }

  let sizeGB = null;
  // "10Gbps" is a link speed, not a file size: the unit must end the token.
  const size = text.match(/([\d]+(?:\.\d+)?)\s*(gb|mb)(?![a-z])/i);
  if (size) {
    const value = Number(size[1]);
    if (Number.isFinite(value) && value > 0) {
      sizeGB = /gb/i.test(size[2]) ? value : value / 1024;
    }
  }

  return {
    resolution,
    sizeGB,
    audio: extractAudio(text),
    tags: extractTags(text),
  };
}

/** Does the label's audio match what the viewer asked for? */
function audioMatch(audio, preferred) {
  if (!Array.isArray(audio) || !audio.length) return 0;
  const want = String(preferred || "original").toLowerCase();
  if (want === "original") {
    return audio.some((token) => token === "original" || token === "multi") ? 1 : 0;
  }
  // The app asks for the title's own language, so a stream labelled as the
  // original track answers that request as well.
  const name = ISO_TO_NAME[want] || want;
  return audio.some(
    (token) => token === name || token === "original" || token === "multi",
  )
    ? 1
    : 0;
}

/**
 * Ranking score (docs/EMBEDWAVE_NXHSA_PLAN.md §B.4).
 * @param {object} source normalized source
 * @param {{audioLang?: string, latencyMs?: number}} [options]
 */
function scoreSource(source, { audioLang = "original", latencyMs = EWMA_START_MS } = {}) {
  const resolutionRank = RESOLUTION_RANK[source?.resolution] ?? 0;
  const tagScore = Math.max(
    0,
    ...((source?.tags || []).map((tag) => TAG_TIERS[tag] ?? 0)),
  );
  const size = Math.min(Number(source?.sizeGB) || 0, 5);
  const latency = Math.min(Math.max(Number(latencyMs) || 0, 0) / 1000, 4);
  return (
    1000 * resolutionRank +
    100 * audioMatch(source?.audio, audioLang) +
    20 * tagScore +
    size -
    latency
  );
}

/** A short label for the in-player quality menu (the player caps it at 40). */
function describeSource(source) {
  const parts = [];
  if (source?.resolution) parts.push(`${source.resolution}p`);
  if (Number.isFinite(source?.sizeGB)) {
    parts.push(
      source.sizeGB >= 1
        ? `${source.sizeGB.toFixed(2)} GB`
        : `${Math.max(1, Math.round(source.sizeGB * 1024))} MB`,
    );
  }
  if (source?.audio?.length) parts.push(source.audio.join("/"));
  const tiered = (source?.tags || []).filter((tag) => TAG_TIERS[tag]);
  if (tiered.length) parts.push(tiered[0]);
  const text = parts.join(" · ");
  if (!text) return String(source?.label || "Stream").slice(0, 40);
  return text.length <= 40 ? text : text.slice(0, 40);
}

/** Does this URL look like a landing page rather than media? */
function looksLikePageUrl(url, type) {
  let parsed;
  try {
    parsed = new URL(url);
  } catch {
    return true;
  }
  if (PAGE_HOSTS.test(parsed.hostname)) return true;
  const last = parsed.pathname.split("/").filter(Boolean).pop() || "";
  if (MEDIA_EXT.test(last)) return false;
  if (type === "m3u8") return false;
  // A signed, extension-less MP4 is still a file; an unsigned one is a page.
  return !SIGNED_QUERY.test(parsed.search);
}

function normalizeProvider(row) {
  const scraper = String(row?.scraper ?? row?.id ?? "");
  return {
    id: scraper,
    name: String(row?.name ?? scraper),
    scraper,
    country: row?.country ? String(row.country) : null,
    flagImg: row?.flagImg ? String(row.flagImg) : null,
    qualityCap: row?.quality ? String(row.quality) : null,
    webSupport: row?.web_support !== false,
    dlSupport: row?.dl_support === true,
    priority: Number.isFinite(row?.high_priority)
      ? Number(row.high_priority)
      : Number.MAX_SAFE_INTEGER,
    types: Array.isArray(row?.types) ? row.types.map(String) : null,
  };
}

function normalizeSource(row, provider) {
  const url = typeof row?.url === "string" ? row.url : "";
  const label = String(row?.label ?? row?.quality ?? "");
  const declared = String(row?.type ?? "").toLowerCase();
  const type =
    declared === "hls" || declared === "m3u8" || /\.m3u8(\?|$)/i.test(url)
      ? "m3u8"
      : "mp4";
  const isEmbed = row?.isEmbed === true;

  let pathname = "";
  try {
    pathname = new URL(url).pathname;
  } catch {
    pathname = "";
  }
  // The app's own player plays MP4 and HLS only, so a container it cannot
  // demux (MKV, AVI, …) is not offered as a stream.
  const containerOk =
    (!declared || PLAYABLE_TYPES.has(declared)) && !UNPLAYABLE_EXT.test(pathname);

  let reason = null;
  if (isEmbed) reason = "embed";
  else if (!url) reason = "missing";
  else if (!containerOk) reason = "container";
  else if (looksLikePageUrl(url, type)) reason = "page";

  return {
    id: String(row?.id ?? ""),
    provider,
    url,
    type,
    label,
    ...parseLabel(label),
    isEmbed,
    needsResolve: reason !== null,
    reason,
    playable: reason === null,
    referer: HEADER_POLICY[provider]?.Referer ?? null,
    headers: { ...(HEADER_POLICY[provider] || {}) },
  };
}

// ── HTTP ─────────────────────────────────────────────────────────────────────

async function readCapped(res, maxBytes) {
  const declared = Number(res.headers?.get?.("content-length"));
  if (Number.isFinite(declared) && declared > maxBytes) {
    throw new Error("response too large");
  }
  const reader = res.body?.getReader?.();
  if (!reader) {
    const text = await res.text();
    if (Buffer.byteLength(text) > maxBytes) throw new Error("response too large");
    return text;
  }
  const chunks = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > maxBytes) {
      await reader.cancel().catch(() => {});
      throw new Error("response too large");
    }
    chunks.push(Buffer.from(value));
  }
  return Buffer.concat(chunks).toString("utf8");
}

function isAbort(error) {
  return (
    error?.name === "AbortError" ||
    error?.name === "TimeoutError" ||
    /aborted|timeout/i.test(String(error?.message ?? ""))
  );
}

const API_HEADERS = {
  "User-Agent": USER_AGENT,
  Accept: "application/json, text/plain, */*",
  "Accept-Language": "en-US,en;q=0.9",
  Referer: `${BASE}/`,
  Origin: BASE,
};

function requestSalt() {
  return crypto.randomBytes(8).toString("hex").slice(0, 10);
}

// ── Layer ────────────────────────────────────────────────────────────────────

/**
 * @param {object} [options]
 * @param {typeof fetch} [options.fetchImpl]
 * @param {() => number} [options.now]
 * @param {object|null} [options.cache] persistence (src/ipc/arabicCache.js)
 * @param {(url: string) => Promise<URL>} [options.guard] SSRF guard, injectable
 *   so the fixtures never resolve a hostname
 */
function createLayer({
  fetchImpl = globalThis.fetch,
  now = () => Date.now(),
  cache = null,
  guard = assertPublicUrl,
} = {}) {
  if (typeof fetchImpl !== "function") throw new Error("fetch unavailable");

  const memory = new Map();
  const load = (key) => {
    if (memory.has(key)) return memory.get(key);
    const stored = cache?.get(key)?.value ?? null;
    if (stored) memory.set(key, stored);
    return stored;
  };
  const save = (key, value) => {
    if (value === null || value === undefined) {
      memory.delete(key);
      cache?.remove?.(key);
      return;
    }
    memory.set(key, value);
    cache?.set(key, value);
  };

  // ── key ────────────────────────────────────────────────────────────────────
  let keyValue = null;
  let keyPending = null;

  async function fetchText(url, maxBytes, timeoutMs) {
    try {
      await guard(url);
    } catch {
      return null;
    }
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const res = await fetchImpl(url, {
        headers: { "User-Agent": USER_AGENT, Accept: "*/*" },
        signal: controller.signal,
      });
      if (!res.ok) return null;
      return await readCapped(res, maxBytes);
    } catch {
      return null;
    } finally {
      clearTimeout(timer);
    }
  }

  async function keyFromBundle() {
    const deadline = now() + KEY_FETCH_BUDGET_MS;
    const candidates = [KNOWN_KEY_CHUNK];
    const html = await fetchText(`${BASE}/`, MAX_BODY_BYTES, KEY_FETCH_TIMEOUT_MS);
    if (html) {
      const refs = [
        ...new Set(html.match(/static\/chunks\/[^"'\\\s]+\.js/g) || []),
      ].slice(0, MAX_CHUNKS);
      candidates.push(...refs.map((ref) => `/_next/${ref}`));
    }
    for (const path of candidates) {
      if (now() >= deadline) break;
      const text = await fetchText(`${BASE}${path}`, MAX_CHUNK_BYTES, KEY_FETCH_TIMEOUT_MS);
      const match = text?.match(KEY_PATTERN);
      if (match) return match[1];
    }
    return null;
  }

  async function getKey(force = false) {
    if (!force && keyValue) return keyValue;
    if (keyPending) return keyPending;
    keyPending = (async () => {
      if (!force) {
        const stored = load("key");
        if (stored?.value && now() - (stored.at || 0) < KEY_TTL_MS) {
          keyValue = stored.value;
          return keyValue;
        }
      }
      const fresh = await keyFromBundle();
      if (fresh) {
        keyValue = fresh;
        save("key", { value: fresh, at: now() });
        return keyValue;
      }
      keyValue = keyValue || SHIPPED_KEY;
      return keyValue;
    })().finally(() => {
      keyPending = null;
    });
    return keyPending;
  }

  // ── API ────────────────────────────────────────────────────────────────────
  async function callApi(path, payload, { timeoutMs = PROVIDER_TIMEOUT_MS, allowKeyRetry = true } = {}) {
    const key = await getKey();
    const url = `${BASE}${path}?q=${encodeURIComponent(
      encrypt({ ...payload, _req_ts: now(), _req_salt: requestSalt() }, key),
    )}`;
    await guard(url);

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const res = await fetchImpl(url, {
        headers: API_HEADERS,
        signal: controller.signal,
      });
      if (!res.ok) {
        return { ok: false, status: res.status, error: `HTTP ${res.status}` };
      }
      const text = await readCapped(res, MAX_BODY_BYTES);
      let json;
      try {
        json = JSON.parse(text);
      } catch {
        return { ok: false, error: "Malformed response" };
      }
      if (!json || typeof json._hash !== "string") {
        return { ok: false, error: "Unexpected response" };
      }
      let data;
      try {
        data = decrypt(json._hash, key);
      } catch {
        // The key rotated: read it from the bundle and try exactly once more.
        if (!allowKeyRetry) {
          return { ok: false, error: "Could not read the provider response" };
        }
        const fresh = await getKey(true);
        if (!fresh || fresh === key) {
          return { ok: false, error: "Could not read the provider response" };
        }
        return callApi(path, payload, { timeoutMs, allowKeyRetry: false });
      }
      return { ok: true, data };
    } catch (error) {
      if (isAbort(error)) return { ok: false, timeout: true, error: "Timed out" };
      return { ok: false, error: String(error?.message || error) };
    } finally {
      clearTimeout(timer);
    }
  }

  // ── health ─────────────────────────────────────────────────────────────────
  const stateKey = (providerId) => `provider:${providerId}`;
  const missKey = (providerId, mediaKey) => `miss:${providerId}:${mediaKey}`;

  const readState = (providerId) => {
    const state = load(stateKey(providerId));
    return state && typeof state === "object" ? state : {};
  };
  const writeState = (providerId, patch) => {
    save(stateKey(providerId), { ...readState(providerId), ...patch });
  };

  function recordSuccess(providerId, latencyMs) {
    const state = readState(providerId);
    const previous = Number.isFinite(state.ewma) ? state.ewma : EWMA_START_MS;
    writeState(providerId, {
      ewma: EWMA_ALPHA * latencyMs + (1 - EWMA_ALPHA) * previous,
      cooldownUntil: 0,
      lastSuccess: now(),
      lastError: null,
    });
  }

  function recordFailure(providerId, reason) {
    writeState(providerId, {
      cooldownUntil: now() + COOLDOWN_MS,
      lastError: String(reason || "failed").slice(0, 200),
    });
  }

  function pruneMisses() {
    const keys = [...memory.keys()].filter((key) => key.startsWith("miss:"));
    if (keys.length <= MAX_MISS_ENTRIES) return;
    for (const key of keys) {
      const entry = memory.get(key);
      if (!entry || now() - (entry.at || 0) > COOLDOWN_MS) save(key, null);
    }
  }

  function recordMiss(providerId, mediaKey) {
    save(missKey(providerId, mediaKey), { at: now() });
    pruneMisses();
  }

  const isMissing = (providerId, mediaKey) => {
    const entry = load(missKey(providerId, mediaKey));
    return !!entry && now() - (entry.at || 0) < COOLDOWN_MS;
  };

  const coolingDown = (providerId) =>
    Number(readState(providerId).cooldownUntil || 0) > now();

  const latencyFor = (providerId, measured) =>
    Number.isFinite(measured)
      ? measured
      : Number(readState(providerId).ewma) || EWMA_START_MS;

  // ── catalog ────────────────────────────────────────────────────────────────
  async function listProviders(args) {
    const res = await callApi(
      "/api/servers",
      {
        tmdbId: args.tmdbId,
        imdb_id: args.imdbId,
        type: args.type,
        season: args.season,
        episode: args.episode,
      },
      { timeoutMs: CATALOG_TIMEOUT_MS },
    );
    if (!res.ok) return { ok: false, error: res.error || "Provider list unavailable" };
    const rows = Array.isArray(res.data?.servers) ? res.data.servers : [];
    const providers = rows
      .filter((row) => {
        if (row?.isDisable) return false;
        const id = String(row?.scraper ?? row?.id ?? "");
        // third-party iframes and the cookie-gated provider are not streams
        if (!id || LOCAL_EMBED.test(id) || LOCAL_EMBED.test(String(row?.id ?? ""))) {
          return false;
        }
        if (id === COOKIE_GATED) return false;
        if (Array.isArray(row?.types) && row.types.length && !row.types.includes(args.type)) {
          return false;
        }
        return true;
      })
      .map(normalizeProvider);
    return { ok: true, providers };
  }

  // ── one provider ───────────────────────────────────────────────────────────
  async function listSources(args, { timeoutMs = PROVIDER_TIMEOUT_MS } = {}) {
    const provider = args.provider;
    const started = now();
    const res = await callApi(
      "/api/sources",
      {
        ex_lang: false,
        provider,
        tmdbId: args.tmdbId,
        imdb_id: args.imdbId,
        type: args.type,
        season: args.season,
        episode: args.episode,
      },
      { timeoutMs },
    );
    const latencyMs = now() - started;

    if (!res.ok) {
      // A transport failure says something about the provider; a clean "no
      // sources for this title" does not, so only the first cools it down.
      if (res.timeout || !/^HTTP 404$/.test(String(res.error))) {
        recordFailure(provider, res.error);
      }
      return {
        ok: false,
        provider,
        status: res.timeout ? "timeout" : "error",
        error: res.error || "Provider failed",
        latencyMs,
      };
    }

    const rows = Array.isArray(res.data?.sources) ? res.data.sources : [];
    if (!rows.length) {
      recordMiss(provider, args.mediaKey);
      return {
        ok: false,
        provider,
        status: "empty",
        error: String(res.data?.error || "No sources"),
        latencyMs,
      };
    }

    recordSuccess(provider, latencyMs);
    const sources = rows.map((row) => normalizeSource(row, provider));
    return { ok: true, provider, status: "ok", sources, latencyMs };
  }

  // Resolve with the value if it arrives inside the budget, otherwise with [].
  function withBudget(promise, ms) {
    return new Promise((resolve) => {
      const timer = setTimeout(() => resolve([]), ms);
      promise.then(
        (value) => {
          clearTimeout(timer);
          resolve(value);
        },
        () => {
          clearTimeout(timer);
          resolve([]);
        },
      );
    });
  }

  // ── the provider's own subtitle list ───────────────────────────────────────
  // The provider's player shows one OpenSubtitles file per language for the
  // episode. Those are the tracks the viewer sees in its subtitle menu, so the
  // app offers the same list instead of only what the stream happens to carry.
  const SUBTITLE_CACHE_MS = 30 * 60 * 1000;

  function normalizeSubtitles(rows) {
    const seen = new Set();
    const list = [];
    for (const row of Array.isArray(rows) ? rows.slice(0, 40) : []) {
      const url = String(row?.uri ?? "").slice(0, 2048);
      if (!/^https?:\/\//i.test(url) || seen.has(url)) continue;
      const language = String(row?.language ?? "")
        .toLowerCase()
        .replace(/[^a-z]/g, "")
        .slice(0, 3);
      const label = String(row?.title ?? "").replace(/\p{Cc}/gu, " ").trim().slice(0, 40);
      if (!language || !label) continue;
      seen.add(url);
      list.push({ url, lang: language, label });
    }
    return list;
  }

  async function listSubtitles(args) {
    const key = `subs:${args.mediaKey}`;
    const cached = load(key);
    if (cached && now() - cached.at < SUBTITLE_CACHE_MS) {
      return { ok: true, subtitles: cached.subtitles || [] };
    }
    const res = await callApi(
      "/api/subtitles",
      {
        tmdbId: args.tmdbId,
        type: args.type,
        season: args.season,
        episode: args.episode,
      },
      { timeoutMs: CATALOG_TIMEOUT_MS },
    );
    if (!res.ok) return { ok: false, subtitles: [] };
    const subtitles = normalizeSubtitles(res.data?.subtitles);
    save(key, { at: now(), subtitles });
    return { ok: true, subtitles };
  }

  // ── stream probe ───────────────────────────────────────────────────────────
  /**
   * Fetch the first bytes of a stream with exactly the headers the local
   * player will send. A refused referer is retried once with the provider
   * referer; an HTML answer means the URL is a landing page.
   */
  async function probe(url, type, headers) {
    try {
      await guard(url);
    } catch {
      return { ok: false, status: 0, error: "Blocked address" };
    }
    const attempt = async (attemptHeaders) => {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), PROBE_TIMEOUT_MS);
      try {
        const res = await fetchImpl(url, {
          headers: {
            "User-Agent": USER_AGENT,
            Accept: "*/*",
            "Accept-Encoding": "identity",
            Range: "bytes=0-1023",
            ...attemptHeaders,
          },
          redirect: "follow",
          signal: controller.signal,
        });
        const status = res.status;
        if (!res.ok) return { ok: false, status };
        const contentType = String(res.headers?.get?.("content-type") || "");
        let head = "";
        const reader = res.body?.getReader?.();
        if (reader) {
          const { value } = await reader.read();
          head = value ? Buffer.from(value).toString("utf8", 0, 1024) : "";
          await reader.cancel().catch(() => {});
        }
        if (/text\/html/i.test(contentType) || /^\s*</.test(head)) {
          return { ok: false, status, html: true };
        }
        if (type === "m3u8" && !head.trimStart().startsWith("#EXTM3U")) {
          return { ok: false, status, error: "Not a playlist" };
        }
        return { ok: true, status, headers: attemptHeaders };
      } catch (error) {
        return { ok: false, status: 0, error: isAbort(error) ? "Timed out" : String(error?.message || error) };
      } finally {
        clearTimeout(timer);
      }
    };

    const first = await attempt(headers);
    if (first.ok || first.html) return first;
    // A refused referer is retried once with the provider's own.
    if (first.status !== 401 && first.status !== 403) return first;
    const alreadyApplied = Object.keys(FALLBACK_POLICY).every(
      (name) => headers?.[name] === FALLBACK_POLICY[name],
    );
    if (alreadyApplied) return { ...first, refused: true };
    const second = await attempt({ ...headers, ...FALLBACK_POLICY });
    return second.ok ? second : { ...second, refused: true };
  }

  // ── ranking ────────────────────────────────────────────────────────────────
  function rankCandidates(candidates, pin) {
    const list = candidates.map((entry) => ({
      ...entry,
      score: scoreSource(entry.source, {
        audioLang: entry.audioLang,
        latencyMs: entry.latencyMs,
      }),
    }));
    const pinnedProvider = pin?.provider || null;
    list.sort((a, b) => {
      const pinA = pinnedProvider && a.provider.id === pinnedProvider ? 1 : 0;
      const pinB = pinnedProvider && b.provider.id === pinnedProvider ? 1 : 0;
      if (pinA !== pinB) return pinB - pinA;
      if (a.score !== b.score) return b.score - a.score;
      if (a.provider.priority !== b.provider.priority) {
        return a.provider.priority - b.provider.priority;
      }
      return String(a.source.label).length - String(b.source.label).length;
    });
    return list;
  }

  const pinScore = (source, pin) =>
    (pin?.resolution && source.resolution === Number(pin.resolution) ? 2 : 0) +
    (pin?.audio && audioMatch(source.audio, pin.audio) ? 1 : 0);

  function buildQualities(source, siblings, audioLang = "original") {
    const sameKind = siblings
      .filter((entry) => entry.playable && entry.type === source.type)
      .map((entry) => ({
        entry,
        score: scoreSource(entry, { audioLang, latencyMs: 0 }),
      }))
      .sort((a, b) => b.score - a.score)
      .map(({ entry }) => ({ label: describeSource(entry), url: entry.url }));
    const chosen = { label: describeSource(source), url: source.url };
    const without = sameKind.filter((item) => item.url !== source.url);
    return [chosen, ...without].slice(0, MAX_QUALITIES);
  }

  // ── entry points ───────────────────────────────────────────────────────────
  function cleanArgs(args = {}) {
    const type = args.type === "tv" ? "tv" : "movie";
    const toInt = (value, fallback) => {
      const n = Number(value);
      return Number.isFinite(n) && n >= 0 && n < 100000 ? Math.floor(n) : fallback;
    };
    const pin = args.pin && typeof args.pin === "object" ? args.pin : null;
    return {
      type,
      tmdbId: String(args.tmdbId ?? "").replace(/\D/g, "").slice(0, 12),
      imdbId: /^tt\d{6,10}$/.test(String(args.imdbId ?? "")) ? String(args.imdbId) : "",
      season: type === "tv" ? toInt(args.season, 1) : null,
      episode: type === "tv" ? toInt(args.episode, 1) : null,
      audioLang: String(args.audioLang ?? "").slice(0, 12) || "original",
      provider: String(args.provider ?? "").slice(0, 60),
      providerName: String(args.providerName ?? "").slice(0, 80),
      url: String(args.url ?? "").slice(0, 2048),
      pin: pin
        ? {
            provider: String(pin.provider ?? "").slice(0, 60),
            resolution: Number.isFinite(Number(pin.resolution))
              ? Number(pin.resolution)
              : null,
            audio: String(pin.audio ?? "").slice(0, 24) || null,
          }
        : null,
      mediaKey: `${type}:${String(args.tmdbId ?? "")}:${
        type === "tv" ? `${toInt(args.season, 1)}:${toInt(args.episode, 1)}` : ""
      }`,
    };
  }

  async function resolveProviders(args, context = {}) {
    const catalog = await listProviders(args);
    if (!catalog.ok) return catalog;
    const providers = catalog.providers.map((provider) => ({
      ...provider,
      status: coolingDown(provider.id) ? "cooldown" : "pending",
      unavailable: coolingDown(provider.id),
      count: 0,
      best: null,
      bestResolution: null,
      latencyMs: latencyFor(provider.id, NaN),
      error: null,
    }));
    context.report?.({ type: "providers", providers });
    return { ok: true, providers };
  }

  async function resolveSources(args, context = {}) {
    if (!args.provider) return { ok: false, error: "Missing provider" };
    // The viewer asked for this provider by name, so the sweep's cooldown is
    // not a verdict: the request is tried and its own result is reported.
    const res = await listSources(args, { timeoutMs: context.timeoutMs ?? EXPLICIT_TIMEOUT_MS });
    if (!res.ok) return res;
    const provider = {
      id: args.provider,
      name: args.providerName || args.provider,
      priority: Number.MAX_SAFE_INTEGER,
    };
    const ranked = rankCandidates(
      res.sources.map((source) => ({
        source,
        provider,
        latencyMs: res.latencyMs,
        audioLang: args.audioLang,
      })),
      null,
    ).map((entry) => entry.source);
    // Everything the provider offers is returned (the picker shows why a row
    // cannot be played); playable streams come first.
    return {
      ok: true,
      provider: args.provider,
      sources: [
        ...ranked.filter((source) => source.playable),
        ...ranked.filter((source) => !source.playable),
      ],
      latencyMs: res.latencyMs,
    };
  }

  async function resolvePick(args) {
    if (!args.provider || !args.url) return { ok: false, error: "Missing provider or stream" };
    const res = await listSources(args, { timeoutMs: EXPLICIT_TIMEOUT_MS });
    if (!res.ok) return res;
    const match = res.sources.find((source) => source.url === args.url);
    if (!match) return { ok: false, error: "That stream is no longer offered" };
    if (!match.playable) {
      return { ok: false, error: "That stream needs the provider's own player" };
    }
    const verified = await probe(match.url, match.type, match.headers);
    if (!verified.ok) {
      return {
        ok: false,
        error: verified.html
          ? "That link is a page, not a stream"
          : verified.refused
            ? "The stream refused this device"
            : verified.error || `Stream unavailable (${verified.status})`,
      };
    }
    return {
      ok: true,
      provider: args.provider,
      providerName: args.providerName || args.provider,
      source: { ...match, headers: verified.headers },
      qualities: buildQualities(
        { ...match, headers: verified.headers },
        res.sources,
        args.audioLang,
      ),
      matched: {
        title: `${args.providerName || args.provider} · ${describeSource(match)}`,
      },
    };
  }

  async function resolveAuto(args, context = {}) {
    const started = now();
    const catalog = await listProviders(args);
    if (!catalog.ok) return catalog;

    const providers = catalog.providers.map((provider) => ({
      ...provider,
      status: coolingDown(provider.id) ? "cooldown" : "pending",
      unavailable: coolingDown(provider.id),
      count: 0,
      best: null,
      bestResolution: null,
      latencyMs: latencyFor(provider.id, NaN),
      error: null,
    }));
    context.report?.({ type: "providers", providers });

    const byId = new Map(providers.map((provider) => [provider.id, provider]));
    const results = new Map();
    const deadline = started + BUDGET_MS;
    const queue = [...providers];
    const pinned = args.pin?.provider ? byId.get(args.pin.provider) : null;
    if (pinned) {
      queue.splice(queue.indexOf(pinned), 1);
      queue.unshift(pinned);
    }

    const emit = (provider) => context.report?.({ type: "provider", provider });

    const runOne = async (provider) => {
      if (provider.unavailable) {
        emit(provider);
        return;
      }
      if (isMissing(provider.id, args.mediaKey)) {
        provider.status = "empty";
        provider.error = "No sources";
        emit(provider);
        return;
      }
      const remaining = deadline - now();
      if (remaining <= 0) {
        provider.status = "skipped";
        provider.error = "Out of time";
        emit(provider);
        return;
      }
      const res = await listSources(
        { ...args, provider: provider.id },
        { timeoutMs: Math.min(PROVIDER_TIMEOUT_MS, remaining) },
      ).catch((error) => ({
        ok: false,
        status: "error",
        error: String(error?.message || error),
        latencyMs: now() - started,
      }));
      if (res.ok) {
        const playable = res.sources.filter((source) => source.playable);
        const ranked = rankCandidates(
          playable.map((source) => ({
            source,
            provider,
            latencyMs: res.latencyMs,
            audioLang: args.audioLang,
          })),
          null,
        );
        results.set(provider.id, { sources: res.sources, latencyMs: res.latencyMs });
        provider.status = "ok";
        provider.count = playable.length;
        provider.latencyMs = res.latencyMs;
        provider.best = ranked[0] ? describeSource(ranked[0].source) : null;
        // The picker orders servers by quality first; the height of the file
        // the ranker chose is what that order is built on.
        provider.bestResolution = ranked[0]?.source?.resolution ?? null;
      } else {
        provider.status = res.status || "error";
        provider.error = res.error || "Provider failed";
        provider.unavailable = provider.status === "cooldown";
      }
      emit(provider);
    };

    await Promise.all(
      Array.from({ length: CONCURRENCY }, async () => {
        while (queue.length) {
          const provider = queue.shift();
          if (!provider) break;
          await runOne(provider);
        }
      }),
    );

    const candidates = [];
    for (const [providerId, entry] of results) {
      const provider = byId.get(providerId);
      for (const source of entry.sources) {
        if (!source.playable) continue;
        candidates.push({
          source,
          provider,
          latencyMs: latencyFor(providerId, entry.latencyMs),
          audioLang: args.audioLang,
        });
      }
    }
    if (!candidates.length) {
      return {
        ok: false,
        error: "No playable stream found",
        providers,
      };
    }

    let ranked = rankCandidates(candidates, args.pin);
    if (pinned) {
      const pinnedOnly = ranked.filter((entry) => entry.provider.id === pinned.id);
      if (pinnedOnly.length) {
        pinnedOnly.sort(
          (a, b) =>
            pinScore(b.source, args.pin) - pinScore(a.source, args.pin) ||
            b.score - a.score,
        );
        ranked = pinnedOnly;
      }
      // no usable source from the pinned provider: keep the pin, fall through
    }

    for (const size of VERIFY_ROUNDS) {
      const batch = ranked.slice(0, size);
      ranked = ranked.slice(size);
      if (!batch.length) break;
      const verified = await Promise.all(
        batch.map(async (entry) => ({
          entry,
          result: await probe(entry.source.url, entry.source.type, entry.source.headers),
        })),
      );
      const winner = verified.find(({ result }) => result.ok);
      if (winner) {
        const source = { ...winner.entry.source, headers: winner.result.headers };
        const siblings = results.get(winner.entry.provider.id)?.sources ?? [];
        return {
          ok: true,
          provider: winner.entry.provider.id,
          providerName: winner.entry.provider.name,
          source,
          qualities: buildQualities(source, siblings, args.audioLang),
          matched: {
            title: `${winner.entry.provider.name} · ${describeSource(source)}`,
          },
          providers,
        };
      }
    }

    return {
      ok: false,
      error: "Every stream refused this device",
      providers,
    };
  }

  async function resolve(args = {}, context = {}) {
    const clean = cleanArgs(args);
    if (!clean.tmdbId) return { ok: false, error: "Missing title id" };
    const mode = ["providers", "sources", "pick"].includes(args.mode)
      ? args.mode
      : "auto";
    // The subtitle list is fetched alongside the sweep, never in front of it.
    // A slow subtitle service may only cost a short budget, not playback.
    const subtitles = listSubtitles(clean).then(
      (res) => res.subtitles || [],
      () => [],
    );
    const res =
      mode === "providers"
        ? await resolveProviders(clean, context)
        : mode === "sources"
          ? await resolveSources(clean, context)
          : mode === "pick"
            ? await resolvePick(clean, context)
            : await resolveAuto(clean, context);
    if (!res?.ok || !res.source) return res;
    return { ...res, subtitles: await withBudget(subtitles, SUBTITLE_BUDGET_MS) };
  }

  return {
    resolve,
    listProviders,
    listSources,
    listSubtitles,
    probe,
    getKey,
    // exposed for tests and for the IPC layer
    _internal: { load, save, readState, recordSuccess, recordFailure, recordMiss, coolingDown, isMissing },
  };
}

// ── IPC ──────────────────────────────────────────────────────────────────────

function register() {
  let ipcMain = null;
  let app = null;
  try {
    ({ ipcMain, app } = require("electron"));
  } catch {
    return;
  }
  if (!ipcMain?.handle) return;

  let dir = null;
  try {
    dir = app?.getPath ? app.getPath("userData") : null;
  } catch {
    dir = null;
  }
  const layer = createLayer({
    cache: createCache({ dir, namespace: "embedwave" }),
  });

  ipcMain.handle("resolve-embedwave-source", async (event, args = {}) => {
    const requestId =
      typeof args.requestId === "string" ? args.requestId.slice(0, 40) : null;
    const report = (entry) => {
      try {
        if (!event.sender.isDestroyed()) {
          event.sender.send(
            "embedwave-progress",
            requestId ? { ...entry, requestId } : entry,
          );
        }
      } catch {
        // renderer went away
      }
    };
    return layer.resolve(args, { report });
  });
}

module.exports = {
  register,
  createLayer,
  // pure helpers, exported for tests
  encrypt,
  decrypt,
  parseLabel,
  scoreSource,
  audioMatch,
  describeSource,
  looksLikePageUrl,
  normalizeProvider,
  normalizeSource,
  BASE,
  HEADER_POLICY,
  RESOLUTION_RANK,
  TAG_TIERS,
  COOLDOWN_MS,
  EWMA_START_MS,
};
