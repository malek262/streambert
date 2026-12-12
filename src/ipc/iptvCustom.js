// ── Custom IPTV playlists (the viewer's own M3U) ─────────────────────────────
// The public guide (src/ipc/iptv.js) only ever lists NgoLiveTV's published
// embeds. This module is the other half: a playlist the viewer brings
// themselves — a URL or a file they picked — parsed into the same row shape so
// the guide, its filters and the favourites list work on it unchanged.
//
// Playback stays in the app's own player: the stream URL comes from the stored
// playlist, never from the renderer, so the renderer can only ask to play a
// channel that is already in a playlist the viewer imported. http(s) only.

"use strict";

const fs = require("fs");
const path = require("path");
const crypto = require("crypto");

const STORE_FILE = "iptv-custom.json";
const MAX_PLAYLISTS = 25;
const MAX_CHANNELS = 20000;
const MAX_PLAYLIST_BYTES = 32 * 1024 * 1024;
const FETCH_TIMEOUT_MS = 25_000;
const PROBE_TIMEOUT_MS = 6_000;

const CONTROL = /[\p{Cc}\p{Bidi_Control}]/gu;
const text = (value, max = 200) =>
  typeof value === "string"
    ? value.slice(0, max).replace(CONTROL, " ").replace(/\s+/g, " ").trim()
    : "";

const ATTRIBUTE = /([a-zA-Z0-9_-]+)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s,]+))/g;

function parseAttributes(head) {
  const out = {};
  ATTRIBUTE.lastIndex = 0;
  let match;
  while ((match = ATTRIBUTE.exec(head))) {
    const key = match[1].toLowerCase();
    if (!(key in out)) out[key] = match[2] ?? match[3] ?? match[4] ?? "";
  }
  return out;
}

// tvg-language is written as a code, an English name or an Arabic name.
const LANGUAGE_NAMES = {
  english: "en", arabic: "ar", french: "fr", spanish: "es", german: "de",
  turkish: "tr", russian: "ru", hindi: "hi", urdu: "ur", persian: "fa",
  farsi: "fa", kurdish: "ku", portuguese: "pt", italian: "it", dutch: "nl",
  greek: "el", hebrew: "he", swedish: "sv", polish: "pl", romanian: "ro",
  indonesian: "id", malay: "ms", thai: "th", vietnamese: "vi", chinese: "zh",
  japanese: "ja", korean: "ko", czech: "cs", hungarian: "hu", ukrainian: "uk",
  "العربية": "ar", "الإنجليزية": "en", "الانجليزية": "en", "الفرنسية": "fr",
  "الألمانية": "de", "الالمانية": "de", "التركية": "tr", "الفارسية": "fa",
  "الهندية": "hi", "الأردية": "ur", "الاردية": "ur", "الإسبانية": "es",
  "الاسبانية": "es", "الروسية": "ru", "الكردية": "ku", "الصينية": "zh",
};

function languageCode(value) {
  const raw = text(value, 40).toLowerCase();
  if (!raw) return null;
  if (LANGUAGE_NAMES[raw]) return LANGUAGE_NAMES[raw];
  const code = raw.replace("_", "-");
  if (!/^[a-z]{2,3}(?:-[a-z]{2,4})?$/.test(code)) return null;
  try {
    const { language } = new Intl.Locale(code);
    return ["und", "mul", "zxx"].includes(language) ? null : language;
  } catch {
    return null;
  }
}

const languagesOf = (value) =>
  [...new Set(
    text(value, 200)
      .split(/[;,|/]/)
      .map((entry) => languageCode(entry))
      .filter(Boolean),
  )].slice(0, 8);

const countryCode = (value) => {
  const code = text(value, 10).toLowerCase();
  if (!/^[a-z]{2}$/.test(code)) return "";
  return code === "uk" ? "gb" : code;
};

const QUALITY = /\b(4k|2160p|1440p|1080p|720p|576p|480p|360p|uhd|fhd|hd|sd)\b/i;

function qualityOf(name, group) {
  const match = QUALITY.exec(`${name} ${group}`);
  if (!match) return "";
  const value = match[1].toLowerCase();
  if (value === "4k") return "2160p";
  if (value === "uhd") return "2160p";
  if (value === "fhd") return "1080p";
  if (value === "hd") return "720p";
  return value;
}

function streamUrl(value) {
  const raw = text(value, 2000);
  if (!/^https?:\/\//i.test(raw)) return null;
  try {
    const url = new URL(raw);
    if (url.username || url.password) return null;
    return url.href;
  } catch {
    return null;
  }
}

function logoUrl(value) {
  const raw = text(value, 1500);
  if (!raw) return null;
  try {
    const url = new URL(raw);
    return url.protocol === "https:" || url.protocol === "http:" ? url.href : null;
  } catch {
    return null;
  }
}

/**
 * M3U / M3U8 text → guide rows.
 * @param {string} body
 * @param {{playlistId: string}} options
 * @returns {Array<object>} rows in the shape the guide and its filters use
 */
function parsePlaylist(body, { playlistId }) {
  const rows = [];
  const seen = new Set();
  let pending = null;
  let extraGroup = "";
  let options = {};

  const flush = (line) => {
    const url = streamUrl(line);
    if (!url) return;
    const attrs = pending?.attrs || {};
    const name =
      text(pending?.name, 200) ||
      text(attrs["tvg-name"], 200) ||
      text(attrs["tvg-id"], 200) ||
      new URL(url).hostname;
    const groups = [
      ...new Set(
        [
          // The public guide splits a group list on ";"; playlists do the same.
          ...text(attrs["group-title"], 200).split(/[;|]/),
          text(extraGroup, 60),
        ]
          .map((value) => text(value, 60))
          .filter(Boolean),
      ),
    ].slice(0, 5);
    const identity = JSON.stringify([playlistId, url, name]);
    const key = crypto.createHash("sha256").update(identity).digest("hex").slice(0, 24);
    // One row per stream: a playlist that lists the same URL twice would
    // otherwise show (and play) the same channel twice.
    if (!seen.has(url)) {
      seen.add(url);
      const headers = {};
      const agent = text(options["http-user-agent"], 400);
      const referer = text(options["http-referrer"], 400);
      if (agent) headers["User-Agent"] = agent;
      if (referer) headers.Referer = referer;
      rows.push({
        key,
        playlistId,
        stream: url,
        name,
        displayName: name,
        country: countryCode(attrs["tvg-country"]),
        logo: logoUrl(attrs["tvg-logo"]),
        groups,
        quality: qualityOf(name, groups.join(" ")),
        languages: languagesOf(attrs["tvg-language"] ?? attrs["tvg-audio"]),
        geoBlocked: false,
        limitedHours: false,
        ...(Object.keys(headers).length ? { headers } : {}),
      });
    }
    pending = null;
    extraGroup = "";
    options = {};
  };

  for (const rawLine of String(body ?? "").split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line) continue;
    if (line.startsWith("#EXTINF:")) {
      const rest = line.slice("#EXTINF:".length);
      const comma = rest.indexOf(",");
      pending = {
        attrs: parseAttributes(comma >= 0 ? rest.slice(0, comma) : rest),
        name: comma >= 0 ? rest.slice(comma + 1) : "",
      };
      continue;
    }
    if (line.startsWith("#EXTGRP:")) {
      extraGroup = line.slice("#EXTGRP:".length);
      continue;
    }
    if (line.startsWith("#EXTVLCOPT:")) {
      const option = line.slice("#EXTVLCOPT:".length);
      const equals = option.indexOf("=");
      if (equals > 0) {
        options[option.slice(0, equals).trim().toLowerCase()] = option.slice(equals + 1);
      }
      continue;
    }
    if (line.startsWith("#")) continue;
    if (rows.length >= MAX_CHANNELS) break;
    flush(line);
  }
  return rows;
}

/** Reads a playlist body from a URL or from a file the viewer picked. */
async function loadPlaylistBody(origin, { fetchImpl = globalThis.fetch, readFile = fs.promises.readFile } = {}) {
  if (origin?.kind === "url") {
    const url = streamUrl(origin.value);
    if (!url) throw new Error("Invalid playlist URL");
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS);
    try {
      const response = await fetchImpl(url, {
        headers: { Accept: "audio/x-mpegurl, application/vnd.apple.mpegurl, text/plain, */*" },
        redirect: "follow",
        signal: controller.signal,
      });
      if (!response.ok) throw new Error(`Playlist request failed (${response.status})`);
      const declared = Number(response.headers.get("content-length"));
      if (declared > MAX_PLAYLIST_BYTES) throw new Error("Playlist too large");
      const reader = response.body?.getReader?.();
      if (!reader) return await response.text();
      const chunks = [];
      let bytes = 0;
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        bytes += value.byteLength;
        if (bytes > MAX_PLAYLIST_BYTES) {
          await reader.cancel().catch(() => {});
          throw new Error("Playlist too large");
        }
        chunks.push(value);
      }
      return Buffer.concat(chunks, bytes).toString("utf8");
    } finally {
      clearTimeout(timer);
      controller.abort();
    }
  }

  if (origin?.kind === "file") {
    const file = text(origin.value, 4096);
    if (!file || !path.isAbsolute(file)) throw new Error("Invalid playlist file");
    const stat = fs.statSync(file);
    if (!stat.isFile() || stat.size > MAX_PLAYLIST_BYTES) throw new Error("Playlist file too large");
    return (await readFile(file)).toString("utf8");
  }

  throw new Error("Unknown playlist source");
}

/**
 * HLS or progressive? A playlist URL often has no extension at all, so the
 * first bytes decide; a probe that fails falls back to what the URL suggests.
 */
async function detectKind(url, { fetchImpl = globalThis.fetch } = {}) {
  if (/\.m3u8(\?|$)/i.test(url)) return "m3u8";
  if (/\.(mp4|mkv|webm|mov)(\?|$)/i.test(url)) return "mp4";
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), PROBE_TIMEOUT_MS);
  try {
    const response = await fetchImpl(url, {
      headers: { Range: "bytes=0-2047", Accept: "*/*" },
      redirect: "follow",
      signal: controller.signal,
    });
    const type = String(response.headers.get("content-type") || "");
    if (/mpegurl/i.test(type)) return "m3u8";
    const head = (await response.text()).slice(0, 512);
    return /^\s*#EXTM3U/.test(head) ? "m3u8" : "mp4";
  } catch {
    // Live IPTV is HLS far more often than not.
    return "m3u8";
  } finally {
    clearTimeout(timer);
    controller.abort();
  }
}

function createStore({ dir, now = () => Date.now(), fetchImpl = globalThis.fetch } = {}) {
  const file = dir ? path.join(dir, STORE_FILE) : null;
  let state = null;
  // Paths handed out by the app's own file dialog, so the renderer can only
  // import a file the viewer actually chose.
  const picked = new Map();

  function read() {
    if (state) return state;
    try {
      state = JSON.parse(fs.readFileSync(file, "utf8"));
    } catch {
      state = { version: 1, playlists: [] };
    }
    if (!Array.isArray(state?.playlists)) state = { version: 1, playlists: [] };
    return state;
  }

  function write() {
    if (!file) return;
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, JSON.stringify(state));
  }

  const summary = (playlist) => ({
    id: playlist.id,
    name: playlist.name,
    origin: playlist.origin,
    count: playlist.channels.length,
    addedAt: playlist.addedAt,
    updatedAt: playlist.updatedAt,
  });

  async function load(origin) {
    const body = await loadPlaylistBody(origin, { fetchImpl });
    const id = crypto.randomBytes(8).toString("hex");
    const channels = parsePlaylist(body, { playlistId: id });
    if (!channels.length) throw new Error("No channels found in this playlist");
    return { channels, id };
  }

  async function add({ kind, value, name }) {
    const origin = {
      kind: kind === "file" ? "file" : "url",
      value: text(value, 4096),
    };
    if (origin.kind === "file" && !picked.has(origin.value)) {
      throw new Error("Choose the playlist file in the app");
    }
    const { channels, id } = await load(origin);
    const store = read();
    if (store.playlists.length >= MAX_PLAYLISTS) throw new Error("Too many playlists");
    const at = now();
    const playlist = {
      id,
      name: text(name, 80) || defaultName(origin),
      origin,
      addedAt: at,
      updatedAt: at,
      channels,
    };
    store.playlists.push(playlist);
    write();
    return summary(playlist);
  }

  function defaultName(origin) {
    if (origin.kind === "file") return path.basename(origin.value) || "Playlist";
    try {
      return new URL(origin.value).hostname;
    } catch {
      return "Playlist";
    }
  }

  function remove(id) {
    const store = read();
    const before = store.playlists.length;
    store.playlists = store.playlists.filter((playlist) => playlist.id !== id);
    if (store.playlists.length === before) return false;
    write();
    return true;
  }

  async function refresh(id) {
    const store = read();
    const playlist = store.playlists.find((entry) => entry.id === id);
    if (!playlist) throw new Error("Unknown playlist");
    const { channels } = await load(playlist.origin);
    playlist.channels = channels;
    playlist.updatedAt = now();
    write();
    return summary(playlist);
  }

  function list() {
    return read().playlists.map(summary);
  }

  function channels(id) {
    const playlist = read().playlists.find((entry) => entry.id === id);
    if (!playlist) return null;
    // The per-channel headers stay in the main process.
    return playlist.channels.map(({ headers: _headers, ...row }) => row);
  }

  function channel(id, key) {
    const playlist = read().playlists.find((entry) => entry.id === id);
    return playlist?.channels.find((row) => row.key === key) || null;
  }

  function rememberPicked(filePath) {
    picked.set(filePath, now());
    for (const [entry, at] of picked) {
      if (now() - at > 30 * 60_000) picked.delete(entry);
    }
  }

  return { add, remove, refresh, list, channels, channel, rememberPicked };
}

function register(ipcMain, getMainWindow, { dir, dialog } = {}) {
  // `dir` may be a getter: the user-data path is only needed when a playlist is
  // actually touched.
  let store = null;
  const getStore = () => {
    if (!store) store = createStore({ dir: typeof dir === "function" ? dir() : dir });
    return store;
  };

  const guard = (event) => {
    const wc = getMainWindow()?.webContents;
    return !!wc && event.sender === wc && event.senderFrame === wc.mainFrame;
  };

  ipcMain.handle("iptv-custom-list", (event) =>
    guard(event) ? { ok: true, playlists: getStore().list() } : { ok: false },
  );

  ipcMain.handle("iptv-custom-channels", (event, id) => {
    if (!guard(event)) return { ok: false };
    const channels = getStore().channels(text(id, 40));
    return channels ? { ok: true, channels } : { ok: false };
  });

  ipcMain.handle("iptv-custom-add", async (event, args = {}) => {
    if (!guard(event)) return { ok: false };
    try {
      return { ok: true, playlist: await getStore().add(args) };
    } catch (error) {
      return { ok: false, error: String(error?.message || error).slice(0, 160) };
    }
  });

  ipcMain.handle("iptv-custom-remove", (event, id) =>
    guard(event) ? { ok: getStore().remove(text(id, 40)) } : { ok: false },
  );

  // The same optional IPTV-org station lookup the public guide uses.
  ipcMain.handle("iptv-custom-languages", async (event, id) => {
    if (!guard(event)) return { ok: false };
    const rows = getStore().channels(text(id, 40));
    if (!rows) return { ok: false };
    try {
      const { languagesForRows } = require("./iptv");
      return { ok: true, languages: await languagesForRows(rows) };
    } catch {
      return { ok: true, languages: {} };
    }
  });

  ipcMain.handle("iptv-custom-refresh", async (event, id) => {
    if (!guard(event)) return { ok: false };
    try {
      return { ok: true, playlist: await getStore().refresh(text(id, 40)) };
    } catch (error) {
      return { ok: false, error: String(error?.message || error).slice(0, 160) };
    }
  });

  ipcMain.handle("iptv-custom-pick-file", async (event) => {
    if (!guard(event) || !dialog) return { ok: false };
    const window = getMainWindow();
    const result = await dialog.showOpenDialog(window, {
      title: "Choose an M3U playlist",
      properties: ["openFile"],
      filters: [
        { name: "Playlists", extensions: ["m3u", "m3u8", "txt"] },
        { name: "All files", extensions: ["*"] },
      ],
    });
    const file = result?.canceled ? null : result?.filePaths?.[0];
    if (!file) return { ok: false };
    getStore().rememberPicked(file);
    return { ok: true, path: file, name: path.basename(file) };
  });

  // The stream URL never crosses the renderer boundary: a channel is played by
  // its key inside a playlist the viewer imported.
  ipcMain.handle("iptv-custom-play", async (event, args = {}) => {
    if (!guard(event)) return { ok: false };
    const row = getStore().channel(text(args?.playlistId, 40), text(args?.key, 40));
    if (!row) return { ok: false, error: "Unknown channel" };
    try {
      const { setPlayerVideo } = require("./arabicPlayer");
      const kind = await detectKind(row.stream);
      const started = await setPlayerVideo({
        url: row.stream,
        kind,
        headers: row.headers || {},
        followRedirects: true,
        // The viewer's own playlist: a LAN or loopback stream is theirs.
        allowPrivate: true,
        labels: args?.labels,
        accent: args?.accent,
        language: args?.language,
      });
      return { ok: true, playerUrl: started.playerUrl, kind };
    } catch (error) {
      return { ok: false, error: String(error?.message || error).slice(0, 160) };
    }
  });
}

module.exports = {
  parsePlaylist,
  parseAttributes,
  languageCode,
  createStore,
  detectKind,
  register,
  MAX_CHANNELS,
  MAX_PLAYLIST_BYTES,
};
