"use strict";
// The app's own player page on Android TV.
//
// Desktop serves the player page from a local node server that also proxies
// the stream with the per-source headers. On TV the server is native: this
// module keeps the per-stream configuration, answers the two small text
// requests the native server cannot answer alone (the page markup and HLS
// playlist rewriting), and lets the native side stream the media bytes.

const { callNative, callNativeSafe, onNativeEvent } = require("../src/platform/tv/bridge.js");
const { buildPlayerPage } = require("../src/ipc/playerPage.js");

const MAX_STREAMS = 8;
const streams = new Map();
let serverPromise = null;
let expiredHandler = null;

function randomHex(bytes) {
  const out = new Uint8Array(bytes);
  globalThis.crypto.getRandomValues(out);
  return Array.from(out, (value) => value.toString(16).padStart(2, "0")).join("");
}

/** Same encoding the desktop player page uses for proxied media URLs. */
function proxied(target, token) {
  return `/proxy?t=${token}&url=${encodeURIComponent(target).replace(/\./g, "%2E")}`;
}

/** Every playlist line and URI="..." attribute points back at the proxy. */
function rewritePlaylist(text, playlistUrl, token) {
  const absolute = (value) => new URL(value, playlistUrl).href;
  return String(text)
    .split(/\r?\n/)
    .map((line) => {
      const trimmed = line.trim();
      if (!trimmed) return line;
      if (trimmed.startsWith("#")) {
        return line.replace(/URI="([^"]+)"/g, (_, value) => `URI="${proxied(absolute(value), token)}"`);
      }
      return proxied(absolute(trimmed), token);
    })
    .join("\n");
}

async function serverPort() {
  if (!serverPromise) {
    serverPromise = callNative("player.server.start", {}, { timeoutMs: 15000 })
      .then((result) => Number(result?.port) || 0)
      .catch(() => 0);
  }
  const port = await serverPromise;
  if (!port) serverPromise = null;
  return port;
}

function remember(token, entry) {
  streams.set(token, entry);
  while (streams.size > MAX_STREAMS) {
    const oldest = streams.keys().next().value;
    streams.delete(oldest);
  }
}

/**
 * @param {object} args same shape the desktop handlers accept
 * @param {"arabic"|"hianime"|"embedwave"} flavor
 */
async function setPlayerVideo(args = {}, flavor = "hianime") {
  const url = typeof args.url === "string" ? args.url : "";
  if (!/^https?:\/\//i.test(url)) return { error: "invalid stream url" };

  const token = randomHex(18);
  const nonce = randomHex(12);
  const referer = typeof args.referer === "string" && args.referer ? args.referer : null;
  const userAgent = typeof args.userAgent === "string" && args.userAgent ? args.userAgent : null;
  const headers = args.headers && typeof args.headers === "object" ? { ...args.headers } : {};

  const html = buildPlayerPage(
    {
      url,
      kind: args.kind || (/\.m3u8(\?|$)/i.test(url) ? "m3u8" : "mp4"),
      subtitle: args.subtitle || null,
      subtitleLang: flavor === "arabic" ? "ar" : args.subtitleLang,
      subtitles: Array.isArray(args.subtitles) ? args.subtitles : undefined,
      startTime: args.startTime,
      qualities: Array.isArray(args.qualities) ? args.qualities : undefined,
      labels: args.labels,
      accent: args.accent,
      language: args.language,
    },
    { token, nonce },
  );

  remember(token, { html, referer, userAgent, headers });
  const port = await serverPort();
  if (!port) {
    streams.delete(token);
    return { error: "player server unavailable" };
  }

  await callNativeSafe("player.session.register", { token, referer, userAgent, headers });
  return { playerUrl: `http://127.0.0.1:${port}/player?t=${token}` };
}

function closePlayer(token) {
  if (typeof token !== "string" || !token) return false;
  const existed = streams.delete(token);
  callNativeSafe("player.session.release", { token });
  return existed;
}

function setExpiredHandler(fn) {
  expiredHandler = typeof fn === "function" ? fn : null;
}

function install() {
  onNativeEvent("player.render", async (data) => {
    const requestId = data?.requestId;
    const entry = streams.get(data?.token);
    if (!entry) {
      await callNativeSafe("player.render.result", { requestId, status: 404, body: "" });
      return;
    }
    await callNativeSafe("player.render.result", {
      requestId,
      status: 200,
      headers: { "content-type": "text/html; charset=utf-8" },
      body: entry.html,
    });
  });

  onNativeEvent("player.rewrite", async (data) => {
    const text = rewritePlaylist(data?.text || "", data?.playlistUrl || "", data?.token || "");
    await callNativeSafe("player.rewrite.result", { requestId: data?.requestId, text });
  });

  onNativeEvent("player.expired", (data) => {
    if (expiredHandler) {
      try {
        expiredHandler({ token: data?.token });
      } catch {
        /* the resolver reports its own failure */
      }
    }
  });
}

module.exports = { install, setPlayerVideo, closePlayer, setExpiredHandler, rewritePlaylist, serverPort };
