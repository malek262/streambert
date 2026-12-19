// ── Built-in stream downloader ───────────────────────────────────────────────
// Downloads exactly what the player resolved: an HLS playlist (parallel
// segments, AES-128, byte ranges, fMP4 init maps) or a progressive file
// (parallel range requests). Every response is validated, so a challenge page
// or a placeholder image can never be written into the output as if it were
// video, and the container is sniffed before the file gets its extension.
//
// Pure Node (no Electron): the IPC layer passes an AbortSignal and receives
// progress callbacks. Unit-tested in test/downloader.test.mjs.

"use strict";

const fs = require("fs");
const fsp = require("fs/promises");
const path = require("path");
const crypto = require("crypto");
const http = require("http");
const https = require("https");
const { spawn } = require("child_process");

const USER_AGENT =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Safari/537.36";
const PLAYLIST_MAX = 8 * 1024 * 1024;
const PROBE_MAX = 256 * 1024;
const MAX_REDIRECTS = 5;
const REQUEST_TIMEOUT = 30000;
const ATTEMPTS = 3;
const CHUNK_BYTES = 16 * 1024 * 1024;
const MAX_SEGMENTS = 40000;
/** A body that is not media: challenge pages, error JSON, tracking pixels. */
const NOT_MEDIA = /^(image|text\/html|text\/plain|application\/json|application\/xml)/i;

class DownloadError extends Error {
  constructor(message, code = "failed") {
    super(message);
    this.name = "DownloadError";
    this.code = code;
  }
}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/** A signal that aborts when either input does. */
function mergeSignals(first, second) {
  if (!first) return second;
  if (!second) return first;
  const controller = new AbortController();
  const abort = () => controller.abort();
  if (first.aborted || second.aborted) controller.abort();
  else {
    first.addEventListener("abort", abort, { once: true });
    second.addEventListener("abort", abort, { once: true });
  }
  return controller.signal;
}

// ── HTTP ─────────────────────────────────────────────────────────────────────

const agents = new Map();
function agentFor(protocol) {
  if (!agents.has(protocol)) {
    const lib = protocol === "https:" ? https : http;
    agents.set(protocol, new lib.Agent({ keepAlive: true, maxSockets: 16 }));
  }
  return agents.get(protocol);
}

/**
 * One GET with redirects followed.
 * `sink.buffer` collects at most `sink.maxBytes`; `sink.file` streams to a
 * path; `sink.handle` + `sink.start` streams into an open file at a position.
 */
function request(url, options = {}) {
  const {
    headers = {},
    signal,
    timeout = REQUEST_TIMEOUT,
    range,
    sink,
    depth = 0,
    followRedirects = true,
  } = options;
  return new Promise((resolve, reject) => {
    let target;
    try {
      target = new URL(url);
    } catch {
      reject(new DownloadError(`Invalid URL: ${url}`, "bad-url"));
      return;
    }
    if (target.protocol !== "http:" && target.protocol !== "https:") {
      reject(new DownloadError(`Unsupported protocol: ${target.protocol}`, "bad-url"));
      return;
    }
    if (signal?.aborted) {
      reject(new DownloadError("Cancelled", "cancelled"));
      return;
    }
    const lib = target.protocol === "https:" ? https : http;
    const req = lib.request(
      target,
      {
        method: "GET",
        agent: agentFor(target.protocol),
        headers: {
          "User-Agent": USER_AGENT,
          Accept: "*/*",
          "Accept-Encoding": "identity",
          ...(range ? { Range: range } : {}),
          ...headers,
        },
      },
      (res) => {
        const status = res.statusCode || 0;
        const location = res.headers.location;
        // A provider that answers a redirected file with a decoy (AlooyTV)
        // must not have that decoy written out as the episode.
        if (status >= 300 && status < 400 && location && !followRedirects) {
          res.resume();
          reject(new DownloadError("The server redirected this file", "redirect"));
          return;
        }
        if (status >= 300 && status < 400 && location && depth < MAX_REDIRECTS) {
          res.resume();
          request(new URL(location, target).href, { ...options, depth: depth + 1 }).then(
            resolve,
            reject,
          );
          return;
        }
        const result = { status, headers: res.headers, url: target.href, bytes: 0 };

        if (sink?.buffer) {
          const chunks = [];
          const limit = sink.maxBytes ?? PLAYLIST_MAX;
          let size = 0;
          res.on("data", (chunk) => {
            size += chunk.length;
            if (size <= limit) chunks.push(chunk);
            else res.destroy();
          });
          res.on("end", () => {
            result.bytes = Math.min(size, limit);
            result.truncated = size > limit;
            result.body = Buffer.concat(chunks);
            resolve(result);
          });
          res.on("close", () => {
            if (!result.body) {
              result.bytes = Math.min(size, limit);
              result.truncated = size > limit;
              result.body = Buffer.concat(chunks);
              resolve(result);
            }
          });
          res.on("error", reject);
          return;
        }

        // A positioned write opens its own descriptor: a shared FileHandle
        // keeps its reference until every stream is destroyed, so closing it
        // would wait on finished streams.
        const stream =
          sink?.start != null
            ? fs.createWriteStream(sink.file, { flags: "r+", start: sink.start })
            : fs.createWriteStream(sink.file);
        res.on("data", (chunk) => {
          result.bytes += chunk.length;
        });
        res.on("error", reject);
        stream.on("error", reject);
        stream.on("finish", () => resolve(result));
        res.pipe(stream);
      },
    );
    req.setTimeout(timeout, () =>
      req.destroy(new DownloadError(`Request timed out: ${url}`, "timeout")),
    );
    req.on("error", reject);
    if (signal) {
      const abort = () => req.destroy(new DownloadError("Cancelled", "cancelled"));
      signal.addEventListener("abort", abort, { once: true });
      req.on("close", () => signal.removeEventListener("abort", abort));
    }
    req.end();
  });
}

async function fetchBuffer(url, options = {}) {
  const res = await request(url, {
    ...options,
    sink: { buffer: true, maxBytes: options.maxBytes ?? PLAYLIST_MAX },
  });
  if (res.status < 200 || res.status >= 300) {
    throw new DownloadError(`HTTP ${res.status} from ${res.url}`, `http-${res.status}`);
  }
  return res;
}

/** Streams the body into `sink` ({file} or {handle,start}) and returns the result. */
async function fetchToSink(url, sink, options = {}) {
  const res = await request(url, { ...options, sink });
  if (res.status < 200 || res.status >= 300) {
    throw new DownloadError(`HTTP ${res.status} from ${res.url}`, `http-${res.status}`);
  }
  return res;
}

// ── Playlist parsing ─────────────────────────────────────────────────────────

const absolute = (uri, base) => {
  try {
    return new URL(uri, base).href;
  } catch {
    return null;
  }
};

function parseAttributes(value) {
  const out = {};
  const re = /([A-Z0-9-]+)=("([^"]*)"|([^,]*))/gi;
  let match;
  while ((match = re.exec(value))) {
    out[match[1].toUpperCase()] = match[3] !== undefined ? match[3] : match[4];
  }
  return out;
}

function parseByteRange(value, previousEnd) {
  const [lengthText, offsetText] = String(value).split("@");
  const length = Number(lengthText);
  if (!Number.isFinite(length) || length <= 0) return null;
  const offset = offsetText === undefined ? previousEnd : Number(offsetText);
  return Number.isFinite(offset) ? { length, offset } : null;
}

function parseKey(value, baseUrl) {
  const attrs = parseAttributes(value);
  const method = String(attrs.METHOD || "").toUpperCase();
  if (!method || method === "NONE") return null;
  if (method !== "AES-128") {
    throw new DownloadError(`Unsupported HLS key method: ${method}`, "unsupported");
  }
  const uri = absolute(attrs.URI || "", baseUrl);
  if (!uri) throw new DownloadError("HLS key without a URI", "unsupported");
  const iv = attrs.IV
    ? Buffer.from(String(attrs.IV).replace(/^0x/i, "").padStart(32, "0"), "hex")
    : null;
  return { method, uri, iv };
}

/** @returns {{segments: Array, endList: boolean, targetDuration: number}} */
function parseMediaPlaylist(text, baseUrl) {
  const segments = [];
  let key = null;
  let map = null;
  let sequence = 0;
  let targetDuration = 0;
  let endList = false;
  let pendingRange = null;
  let rangeEnd = 0;

  for (const raw of String(text).split(/\r?\n/)) {
    const line = raw.trim();
    if (!line) continue;
    if (line.startsWith("#EXT-X-MEDIA-SEQUENCE:")) {
      sequence = Number(line.split(":")[1]) || 0;
    } else if (line.startsWith("#EXT-X-TARGETDURATION:")) {
      targetDuration = Number(line.split(":")[1]) || 0;
    } else if (line === "#EXT-X-ENDLIST") {
      endList = true;
    } else if (line.startsWith("#EXT-X-KEY:")) {
      key = parseKey(line.slice("#EXT-X-KEY:".length), baseUrl);
    } else if (line.startsWith("#EXT-X-MAP:")) {
      const attrs = parseAttributes(line.slice("#EXT-X-MAP:".length));
      const uri = absolute(attrs.URI || "", baseUrl);
      if (uri) {
        map = {
          url: uri,
          range: attrs.BYTERANGE ? parseByteRange(attrs.BYTERANGE, 0) : null,
        };
      }
    } else if (line.startsWith("#EXT-X-BYTERANGE:")) {
      pendingRange = parseByteRange(line.slice("#EXT-X-BYTERANGE:".length), rangeEnd);
    } else if (line.startsWith("#")) {
      continue;
    } else {
      const url = absolute(line, baseUrl);
      if (!url) continue;
      segments.push({ url, key, map, range: pendingRange, sequence: sequence + segments.length });
      if (pendingRange) {
        rangeEnd = pendingRange.offset + pendingRange.length;
        pendingRange = null;
      }
    }
  }
  return { segments, endList, targetDuration };
}

function parseMasterPlaylist(text, baseUrl) {
  const variants = [];
  const audioGroups = new Map();
  const lines = String(text).split(/\r?\n/);
  for (const raw of lines) {
    const line = raw.trim();
    if (!line.startsWith("#EXT-X-MEDIA:")) continue;
    const attrs = parseAttributes(line.slice("#EXT-X-MEDIA:".length));
    const uri = absolute(attrs.URI || "", baseUrl);
    if (String(attrs.TYPE || "").toUpperCase() !== "AUDIO" || !uri) continue;
    const group = attrs["GROUP-ID"] || "";
    if (!audioGroups.has(group)) audioGroups.set(group, []);
    audioGroups.get(group).push({
      url: uri,
      name: attrs.NAME || "",
      default: /^yes$/i.test(String(attrs.DEFAULT || "")),
    });
  }
  for (let index = 0; index < lines.length; index += 1) {
    const line = lines[index].trim();
    if (!line.startsWith("#EXT-X-STREAM-INF:")) continue;
    const attrs = parseAttributes(line.slice("#EXT-X-STREAM-INF:".length));
    let uri = null;
    for (let next = index + 1; next < lines.length; next += 1) {
      const candidate = lines[next].trim();
      if (!candidate || candidate.startsWith("#")) continue;
      uri = absolute(candidate, baseUrl);
      break;
    }
    if (!uri) continue;
    const [width, height] = String(attrs.RESOLUTION || "").split("x").map(Number);
    variants.push({
      url: uri,
      bandwidth: Number(attrs.BANDWIDTH) || 0,
      height: Number.isFinite(height) ? height : 0,
      width: Number.isFinite(width) ? width : 0,
      audioGroup: attrs.AUDIO || null,
      audio: (audioGroups.get(attrs.AUDIO || "") || []).find((entry) => entry.default) ||
        (audioGroups.get(attrs.AUDIO || "") || [])[0] || null,
    });
  }
  return variants;
}

const isPlaylist = (res, text) =>
  /^#EXTM3U/.test(String(text || "").trimStart()) ||
  /mpegurl/i.test(String(res.headers["content-type"] || ""));

/**
 * Follows a master playlist to the best media playlist.
 * @returns {Promise<{playlist: object, audio: object|null}>}
 */
async function resolveMediaPlaylist(res, options) {
  const text = res.body.toString("utf8");
  if (!/#EXT-X-STREAM-INF/.test(text)) {
    return { playlist: { ...parseMediaPlaylist(text, res.url), url: res.url, text }, audio: null };
  }
  const variants = parseMasterPlaylist(text, res.url);
  if (!variants.length) throw new DownloadError("Master playlist without variants", "unsupported");
  const best = [...variants].sort((a, b) => b.height - a.height || b.bandwidth - a.bandwidth)[0];
  const media = await fetchBuffer(best.url, { ...options, maxBytes: PLAYLIST_MAX });
  const mediaText = media.body.toString("utf8");
  if (/#EXT-X-STREAM-INF/.test(mediaText)) {
    throw new DownloadError("Nested master playlists are not supported", "unsupported");
  }
  const playlist = { ...parseMediaPlaylist(mediaText, media.url), url: media.url, text: mediaText };
  if (!best.audio) return { playlist, audio: null };
  // A separate audio rendition: the variant carries video only.
  const audioRes = await fetchBuffer(best.audio.url, { ...options, maxBytes: PLAYLIST_MAX });
  const audioText = audioRes.body.toString("utf8");
  if (/#EXT-X-STREAM-INF/.test(audioText)) {
    throw new DownloadError("Nested master playlists are not supported", "unsupported");
  }
  const audio = { ...parseMediaPlaylist(audioText, audioRes.url), url: audioRes.url, text: audioText };
  return { playlist, audio };
}

// ── Crypto ───────────────────────────────────────────────────────────────────

function sequenceIv(sequence) {
  const iv = Buffer.alloc(16);
  iv.writeUInt32BE(Math.floor(sequence / 0x100000000), 8);
  iv.writeUInt32BE(sequence >>> 0, 12);
  return iv;
}

function decryptAes128(buffer, key, iv) {
  try {
    const decipher = crypto.createDecipheriv("aes-128-cbc", key, iv);
    return Buffer.concat([decipher.update(buffer), decipher.final()]);
  } catch {
    const decipher = crypto.createDecipheriv("aes-128-cbc", key, iv);
    decipher.setAutoPadding(false);
    return Buffer.concat([decipher.update(buffer), decipher.final()]);
  }
}

// ── Validation and retries ───────────────────────────────────────────────────

function assertMedia(res, url) {
  const type = String(res.headers["content-type"] || "");
  if (NOT_MEDIA.test(type)) {
    throw new DownloadError(`${url} answered ${type}`, "not-media");
  }
  if (!res.bytes) throw new DownloadError(`${url} answered an empty body`, "not-media");
}

/** Retries network errors, timeouts, 5xx and rate limits; never a bad body. */
async function withRetry(action, attempts = ATTEMPTS) {
  let lastError;
  for (let attempt = 1; attempt <= attempts; attempt += 1) {
    try {
      return await action();
    } catch (error) {
      lastError = error;
      const code = error instanceof DownloadError ? error.code : "";
      if (code === "cancelled" || code === "not-media" || code === "unsupported" || code === "bad-url") {
        throw error;
      }
      if (/^http-4\d\d$/.test(code) && code !== "http-408" && code !== "http-429") throw error;
      if (attempt === attempts) break;
      await sleep(500 * attempt);
    }
  }
  throw lastError;
}

/**
 * Runs `worker(index, signal)` for every index. The first failure stops the
 * rest through `signal` and is rethrown once every runner has settled, so a
 * cancelled request never becomes an unhandled rejection.
 */
async function runPool(total, limit, worker) {
  let next = 0;
  let firstError = null;
  const controller = new AbortController();
  const runners = Array.from({ length: Math.max(1, Math.min(limit, total)) }, async () => {
    for (;;) {
      if (controller.signal.aborted) return;
      const index = next;
      next += 1;
      if (index >= total) return;
      try {
        await worker(index, controller.signal);
      } catch (error) {
        if (!firstError) firstError = error;
        controller.abort();
        return;
      }
    }
  });
  await Promise.allSettled(runners);
  if (firstError) throw firstError;
}

// ── Progress ─────────────────────────────────────────────────────────────────

function createReporter(onProgress) {
  const started = Date.now();
  let last = 0;
  return (state) => {
    const now = Date.now();
    if (!state.done && now - last < 250) return;
    last = now;
    const seconds = Math.max(0.001, (now - started) / 1000);
    const speed = state.downloaded / seconds;
    const remaining = state.total > 0 ? Math.max(0, state.total - state.downloaded) : 0;
    onProgress({
      downloaded: state.downloaded,
      total: state.total,
      segmentsDone: state.segmentsDone,
      segmentsTotal: state.segmentsTotal,
      speed,
      eta: speed > 0 && remaining > 0 ? remaining / speed : null,
      done: Boolean(state.done),
    });
  };
}

async function readState(statePath) {
  try {
    return JSON.parse(await fsp.readFile(statePath, "utf8"));
  } catch {
    return null;
  }
}

// ── HLS ──────────────────────────────────────────────────────────────────────

async function downloadHls(playlist, options) {
  const { dir, baseName, headers, signal, concurrency, report, log } = options;
  const { segments, endList } = playlist;
  if (!segments.length) throw new DownloadError("Playlist without segments", "unsupported");
  if (segments.length > MAX_SEGMENTS) {
    throw new DownloadError(`Playlist has ${segments.length} segments`, "unsupported");
  }
  if (!endList) log("Live playlist: the current window was downloaded.");

  const fingerprint = crypto
    .createHash("sha1")
    .update(
      [
        playlist.url,
        segments.length,
        segments[0].url,
        segments[segments.length - 1].url,
      ].join("\n"),
    )
    .digest("hex");

  const partsDir = path.join(dir, `${baseName}.parts`);
  const partPath = path.join(dir, `${baseName}.part`);
  const statePath = path.join(dir, `${baseName}.part.json`);
  await fsp.mkdir(partsDir, { recursive: true });

  const state = await readState(statePath);
  let nextWrite = 0;
  let written = 0;
  let initDone = !segments[0].map;
  let resume = false;
  if (state && state.fingerprint === fingerprint && fs.existsSync(partPath)) {
    const size = (await fsp.stat(partPath)).size;
    if (
      Number.isInteger(state.next) &&
      state.next >= 0 &&
      state.next <= segments.length &&
      size >= state.size
    ) {
      await fsp.truncate(partPath, state.size);
      written = state.size;
      nextWrite = state.next;
      initDone = Boolean(state.initDone) || !segments[0].map;
      resume = true;
      log(`Resuming after segment ${nextWrite} of ${segments.length}.`);
    }
  }
  if (!resume) {
    await fsp.writeFile(partPath, Buffer.alloc(0));
    await fsp.writeFile(
      statePath,
      JSON.stringify({ fingerprint, next: 0, size: 0, initDone, total: segments.length }),
    );
  }

  const output = await fsp.open(partPath, "r+");
  const persist = () =>
    fsp.writeFile(
      statePath,
      JSON.stringify({
        fingerprint,
        next: nextWrite,
        size: written,
        initDone,
        total: segments.length,
      }),
    );

  const keys = new Map();
  const keyFor = (key, requestSignal) => {
    if (!keys.has(key.uri)) {
      keys.set(
        key.uri,
        withRetry(() =>
          fetchBuffer(key.uri, {
            headers,
            signal: requestSignal,
            followRedirects: options.followRedirects !== false,
            maxBytes: 64,
          }),
        ).then(
          (res) => {
            if (res.body.length !== 16) {
              keys.delete(key.uri);
              throw new DownloadError("HLS key is not 16 bytes", "unsupported");
            }
            return res.body;
          },
          (error) => {
            keys.delete(key.uri);
            throw error;
          },
        ),
      );
    }
    return keys.get(key.uri);
  };

  const fetchPiece = async (url, range, filePath, requestSignal) => {
    const res = await withRetry(() =>
      fetchToSink(
        url,
        { file: filePath },
        {
          headers,
          signal: requestSignal,
          followRedirects: options.followRedirects !== false,
          range: range ? `bytes=${range.offset}-${range.offset + range.length - 1}` : undefined,
        },
      ),
    );
    assertMedia(res, url);
    if (range && res.bytes !== range.length) {
      throw new DownloadError(`${url} answered ${res.bytes} of ${range.length} bytes`, "short-read");
    }
    return res;
  };

  let downloaded = 0;
  let segmentsDone = nextWrite;
  const ready = new Map();
  let flushing = Promise.resolve();

  const flush = () => {
    flushing = flushing.then(async () => {
      while (ready.has(nextWrite)) {
        const file = ready.get(nextWrite);
        ready.delete(nextWrite);
        const buffer = await fsp.readFile(file);
        await output.write(buffer, 0, buffer.length, written);
        written += buffer.length;
        nextWrite += 1;
        segmentsDone += 1;
        await fsp.rm(file, { force: true });
        report({ downloaded, total: 0, segmentsDone, segmentsTotal: segments.length });
        await persist();
      }
    });
    return flushing;
  };

  const store = async (key, piece, requestSignal) => {
    const file = path.join(partsDir, `${String(key).padStart(6, "0")}.seg`);
    const res = await fetchPiece(piece.url, piece.range, file, requestSignal);
    let final = file;
    if (piece.key) {
      const keyBuffer = await keyFor(piece.key, requestSignal);
      const plain = decryptAes128(
        await fsp.readFile(file),
        keyBuffer,
        piece.key.iv || sequenceIv(piece.sequence),
      );
      final = `${file}.plain`;
      await fsp.writeFile(final, plain);
      await fsp.rm(file, { force: true });
    }
    downloaded += res.bytes;
    ready.set(key, final);
    await flush();
  };

  try {
    if (!initDone && segments[0].map) {
      const file = path.join(partsDir, "init.seg");
      const res = await fetchPiece(segments[0].map.url, segments[0].map.range, file, signal);
      const buffer = await fsp.readFile(file);
      await output.write(buffer, 0, buffer.length, written);
      written += buffer.length;
      initDone = true;
      downloaded += res.bytes;
      await fsp.rm(file, { force: true });
      await persist();
    }

    await runPool(segments.length, concurrency, async (index, inner) => {
      if (index < nextWrite) return;
      // Never run far ahead of the writer: the parts directory stays small.
      while (!inner.aborted && index - nextWrite > concurrency * 3) await sleep(50);
      if (inner.aborted) return;
      await store(index, segments[index], mergeSignals(signal, inner));
    });

    await flush();
  } finally {
    await persist().catch(() => {});
    await output.close().catch(() => {});
  }

  if (nextWrite !== segments.length) {
    throw new DownloadError(
      `Only ${nextWrite} of ${segments.length} segments were written`,
      "short-read",
    );
  }
  report({
    downloaded,
    total: downloaded,
    segmentsDone,
    segmentsTotal: segments.length,
    done: true,
  });
  await fsp.rm(partsDir, { recursive: true, force: true });
  await fsp.rm(statePath, { force: true });
  return { partPath, bytes: written, segments: segments.length };
}

// ── Progressive ──────────────────────────────────────────────────────────────

function totalFromRange(headers) {
  const range = String(headers["content-range"] || "");
  const match = range.match(/\/(\d+)$/);
  return match ? Number(match[1]) : 0;
}

async function downloadProgressive(probe, options) {
  const { dir, baseName, headers, signal, concurrency, report, followRedirects = true } = options;
  const partPath = path.join(dir, `${baseName}.part`);
  const statePath = path.join(dir, `${baseName}.part.json`);

  // One byte decides whether the host really serves ranges.
  const head = await withRetry(() =>
    request(probe.url, {
      headers,
      signal,
      followRedirects,
      range: "bytes=0-0",
      sink: { buffer: true, maxBytes: 16 },
    }),
  );
  const total = head.status === 206 ? totalFromRange(head.headers) : 0;

  if (!total) {
    const streamed = await withRetry(() =>
      fetchToSink(probe.url, { file: partPath }, { headers, signal, followRedirects }),
    );
    assertMedia(streamed, probe.url);
    report({
      downloaded: streamed.bytes,
      total: streamed.bytes,
      segmentsDone: 1,
      segmentsTotal: 1,
      done: true,
    });
    return { partPath, bytes: streamed.bytes, segments: 1 };
  }

  const chunkBytes = Math.max(1, Number(options.chunkBytes) || CHUNK_BYTES);
  const chunks = Math.max(1, Math.ceil(total / chunkBytes));
  const sizeOf = (index) => Math.min(chunkBytes, total - index * chunkBytes);
  const state = await readState(statePath);
  const valid = state && state.url === probe.url && state.total === total && Array.isArray(state.done);
  const done = new Set(valid ? state.done.filter((index) => Number.isInteger(index) && index < chunks) : []);

  const handle = await fsp.open(partPath, fs.existsSync(partPath) ? "r+" : "w+");
  const existing = fs.existsSync(partPath) ? (await fsp.stat(partPath)).size : 0;
  if (!valid || existing !== total) {
    await handle.truncate(total);
    done.clear();
  }
  await handle.close();
  let downloaded = [...done].reduce((sum, index) => sum + sizeOf(index), 0);
  let finished = done.size;
  const persist = () =>
    fsp.writeFile(statePath, JSON.stringify({ url: probe.url, total, done: [...done] }));

  try {
    await runPool(chunks, concurrency, async (index, inner) => {
      if (done.has(index)) return;
      const start = index * chunkBytes;
      const end = start + sizeOf(index) - 1;
      const res = await withRetry(() =>
        fetchToSink(
          probe.url,
          { file: partPath, start },
          {
            headers,
            signal: mergeSignals(signal, inner),
            followRedirects,
            range: `bytes=${start}-${end}`,
          },
        ),
      );
      assertMedia(res, probe.url);
      if (res.bytes !== end - start + 1) {
        throw new DownloadError(
          `${probe.url} answered ${res.bytes} of ${end - start + 1} bytes`,
          "short-read",
        );
      }
      downloaded += res.bytes;
      finished += 1;
      done.add(index);
      report({ downloaded, total, segmentsDone: finished, segmentsTotal: chunks });
      await persist();
    });
  } finally {
    await persist().catch(() => {});
  }

  await fsp.rm(statePath, { force: true });
  report({ downloaded, total, segmentsDone: finished, segmentsTotal: chunks, done: true });
  return { partPath, bytes: total, segments: chunks };
}

// ── Container and remux ──────────────────────────────────────────────────────

async function sniffContainer(filePath) {
  const handle = await fsp.open(filePath, "r");
  const head = Buffer.alloc(16);
  const { bytesRead } = await handle.read(head, 0, 16, 0);
  await handle.close();
  const data = head.subarray(0, bytesRead);
  if (data.length >= 8 && data.subarray(4, 8).toString("latin1") === "ftyp") return "mp4";
  if (data.length >= 4 && data.readUInt32BE(0) === 0x1a45dfa3) return "mkv";
  if (data.length >= 1 && data[0] === 0x47) return "ts";
  if (data.length >= 4 && data.toString("latin1", 0, 4) === "OggS") return "ogg";
  return null;
}

/** @returns {Promise<string|null>} an ffmpeg binary, or null when none exists. */
async function findFfmpeg(configured) {
  for (const candidate of [configured, "/usr/bin/ffmpeg", "/usr/local/bin/ffmpeg", "/opt/homebrew/bin/ffmpeg"]) {
    if (candidate && path.isAbsolute(candidate) && fs.existsSync(candidate)) return candidate;
  }
  return new Promise((resolve) => {
    const probe = spawn(process.platform === "win32" ? "where" : "which", ["ffmpeg"]);
    let out = "";
    probe.stdout.on("data", (chunk) => {
      out += chunk;
    });
    probe.on("error", () => resolve(null));
    probe.on("close", (code) => {
      const first = out.trim().split(/\r?\n/)[0];
      resolve(code === 0 && first ? first : null);
    });
  });
}

function runFfmpeg(bin, args) {
  return new Promise((resolve) => {
    const child = spawn(bin, args);
    let stderr = "";
    child.stderr.on("data", (chunk) => {
      stderr += chunk;
    });
    child.on("error", (error) => resolve({ ok: false, error: String(error.message || error) }));
    child.on("close", (code) => resolve({ ok: code === 0, error: stderr.trim() }));
  });
}

/** Free bytes on the volume that holds `dir`. */
function freeBytes(dir) {
  try {
    const stat = fs.statfsSync(dir);
    return Number(stat.bavail) * Number(stat.bsize);
  } catch {
    return Infinity; // the platform cannot tell: do not block the download
  }
}

/** A finished MP4: its boxes walk to a moov, and no box runs past the file. */
async function isFinishedMp4(file) {
  let handle;
  try {
    handle = await fsp.open(file, "r");
    const { size } = await handle.stat();
    const header = Buffer.alloc(16);
    let offset = 0;
    while (offset + 8 <= size) {
      const { bytesRead } = await handle.read(header, 0, 16, offset);
      if (bytesRead < 8) return false;
      let boxSize = header.readUInt32BE(0);
      const type = header.toString("latin1", 4, 8);
      if (boxSize === 1) boxSize = Number(header.readBigUInt64BE(8));
      if (boxSize < 8 || offset + boxSize > size) return false;
      if (type === "moov") return true;
      offset += boxSize;
    }
    return false;
  } catch {
    return false;
  } finally {
    await handle?.close().catch(() => {});
  }
}

/** Copies one input into MP4, or joins a video and an audio input. */
function remux(bin, inputs, to) {
  const args = ["-y", "-loglevel", "error"];
  for (const input of inputs) args.push("-i", input);
  if (inputs.length > 1) args.push("-map", "0:v:0", "-map", "1:a:0");
  else args.push("-map", "0");
  args.push("-c", "copy", "-movflags", "+faststart", to);
  return runFfmpeg(bin, args);
}

// ── Public API ───────────────────────────────────────────────────────────────

/**
 * Download one stream into `dir` as `<baseName>.<ext>`.
 *
 * @param {object} options
 * @param {string} options.url            playlist or progressive URL
 * @param {string} options.dir            output directory (created when missing)
 * @param {string} options.baseName       file name without extension
 * @param {object} [options.headers]      request headers (Referer, Origin, Cookie…)
 * @param {AbortSignal} [options.signal]
 * @param {number} [options.concurrency]  parallel requests
 * @param {string|null} [options.ffmpeg]  ffmpeg binary for the TS → MP4 remux
 * @param {boolean} [options.remux]       false keeps a transport stream as .ts
 * @param {(state: object) => void} [options.onProgress]
 * @param {(message: string) => void} [options.log]
 * @returns {Promise<{filePath: string, bytes: number, container: string, remuxed: boolean}>}
 */
async function downloadStream(options) {
  const {
    url,
    dir,
    baseName,
    headers = {},
    signal,
    concurrency = 8,
    ffmpeg = null,
    remux: allowRemux = true,
    followRedirects = true,
    chunkBytes = CHUNK_BYTES,
    onProgress = () => {},
    log = () => {},
  } = options;

  if (!/^https?:\/\//i.test(String(url || ""))) {
    throw new DownloadError("Only http(s) streams can be downloaded", "bad-url");
  }
  if (!dir || !baseName) throw new DownloadError("Missing output directory or name", "bad-args");
  await fsp.mkdir(dir, { recursive: true });
  // A season is several gigabytes; a full disk would leave a half-written file
  // and a broken remux behind.
  const MIN_FREE = 512 * 1024 * 1024;
  if (freeBytes(dir) < MIN_FREE) {
    throw new DownloadError(
      "Not enough disk space left in the download folder",
      "no-space",
    );
  }

  const report = createReporter(onProgress);
  // No Range on purpose: a partial playlist would silently lose segments. The
  // body is cut at PROBE_MAX, which is enough to recognise a playlist.
  const probe = await withRetry(() =>
    request(url, {
      headers,
      signal,
      followRedirects,
      sink: { buffer: true, maxBytes: PROBE_MAX },
    }),
  );
  if (probe.status < 200 || probe.status >= 300) {
    throw new DownloadError(`HTTP ${probe.status} from ${probe.url}`, `http-${probe.status}`);
  }
  const text = probe.body.toString("utf8");
  const hls = isPlaylist(probe, text);
  if (!hls && NOT_MEDIA.test(String(probe.headers["content-type"] || ""))) {
    throw new DownloadError(`${url} answered ${probe.headers["content-type"]}`, "not-media");
  }

  const shared = {
    dir,
    baseName,
    headers,
    signal,
    concurrency,
    report,
    log,
    chunkBytes,
    followRedirects,
  };
  let result;
  let audioPart = null;
  if (hls) {
    const { playlist, audio } = await resolveMediaPlaylist(
      probe.truncated
        ? await withRetry(() => fetchBuffer(url, { headers, signal, followRedirects }))
        : probe,
      { headers, signal, followRedirects },
    );
    result = await downloadHls(playlist, shared);
    if (audio) {
      try {
        const audioResult = await downloadHls(audio, { ...shared, baseName: `${baseName}.audio` });
        audioPart = audioResult.partPath;
      } catch (error) {
        log(`Separate audio track skipped: ${error?.message || error}`);
      }
    }
  } else {
    result = await downloadProgressive(probe, shared);
  }

  const container = await sniffContainer(result.partPath);
  if (!container) {
    await fsp.rm(result.partPath, { force: true });
    if (audioPart) await fsp.rm(audioPart, { force: true });
    throw new DownloadError("Downloaded data is not a video container", "not-media");
  }

  let filePath = path.join(dir, `${baseName}.${container}`);
  let remuxed = false;
  if ((container === "ts" || audioPart) && allowRemux) {
    const bin = await findFfmpeg(ffmpeg);
    // The remux writes a second copy: without the room for it the transport
    // stream is kept, which plays as it is.
    const partBytes = fs.statSync(result.partPath).size;
    const room = freeBytes(dir) > partBytes * 1.1 + 64 * 1024 * 1024;
    if (bin && !room) {
      log("Not enough disk space to convert to MP4: the transport stream was kept.");
    } else if (bin) {
      const target = path.join(dir, `${baseName}.mp4`);
      const pending = path.join(dir, `${baseName}.remux.mp4`);
      const outcome = await remux(
        bin,
        audioPart ? [result.partPath, audioPart] : [result.partPath],
        pending,
      );
      const finished = outcome.ok && (await isFinishedMp4(pending));
      if (finished) {
        await fsp.rm(result.partPath, { force: true });
        if (audioPart) await fsp.rm(audioPart, { force: true });
        audioPart = null;
        await fsp.rm(target, { force: true });
        await fsp.rename(pending, target);
        filePath = target;
        remuxed = true;
      } else {
        // A half-written MP4 has no moov atom and plays in no player: it must
        // never be left next to the good file.
        await fsp.rm(pending, { force: true });
        log(`Remux failed, keeping the download as it is: ${outcome.error || "unfinished MP4"}`);
      }
    } else if (!audioPart) {
      log("ffmpeg is not available: the transport stream was kept as .ts.");
    }
  }
  if (audioPart) {
    log("Separate audio track skipped: it needs ffmpeg to join the two streams.");
    await fsp.rm(audioPart, { force: true });
  }
  if (!remuxed) await fsp.rename(result.partPath, filePath);
  const bytes = fs.statSync(filePath).size;
  return {
    filePath,
    bytes,
    segments: result.segments,
    container: remuxed ? "mp4" : container,
    remuxed,
  };
}

module.exports = {
  downloadStream,
  parseMediaPlaylist,
  parseMasterPlaylist,
  parseAttributes,
  parseByteRange,
  isPlaylist,
  sniffContainer,
  findFfmpeg,
  decryptAes128,
  sequenceIv,
  totalFromRange,
  DownloadError,
};
