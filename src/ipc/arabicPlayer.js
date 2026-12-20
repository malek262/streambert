// ── Local player server for the title-resolved source tier ───────────────────
// The Arabic/general providers hand out direct MP4/HLS URLs that cannot simply
// be loaded in the webview: several send `Content-Disposition: attachment`
// (the player session blocks downloads), some require a Referer, one forbids
// any Referer, and AlooyTV 302s to an archive.org decoy video when the request
// is redirected. So the renderer loads this local page instead and every media
// request goes through /proxy with the exact per-source headers.
//
// Hardening: 127.0.0.1 only, per-session token, Host check (DNS rebinding),
// SSRF guard on every proxied target, strict CSP on the player page.

const http = require("http");
const https = require("https");
const fs = require("fs");
const crypto = require("crypto");
const { assertPublicUrl, USER_AGENT, MAX_TEXT_BYTES } = require("./arabicHttp");
const { buildPlayerPage, cleanLabels } = require("./playerPage");

let _server = null;
// Each player page carries its own token, and the proxy only ever serves the
// config that token was minted for. Two resolves can run at once (a channel
// switch, a re-pick) without one page's request borrowing the other's headers.
const MAX_STREAMS = 8;
const _streams = new Map(); // token -> config
let _latestToken = crypto.randomBytes(18).toString("hex");

// Stream tokens expire (24 h on downet/dl365s, ~6 h on Vinovo, per-request and
// IP-bound on FaselHD's CDN). When the origin rejects the media request the
// renderer re-resolves instead of leaving a dead player on screen.
let _onExpired = null;

function setExpiredHandler(handler) {
  _onExpired = typeof handler === "function" ? handler : null;
}



const agents = {
  https: new https.Agent({ keepAlive: true, maxSockets: 8 }),
  http: new http.Agent({ keepAlive: true, maxSockets: 8 }),
};

// Dots are escaped so the app's "*://*/*.m3u8*" interception does not treat the
// local proxy URL as a captured stream.
function proxied(target, token = _latestToken) {
  const encoded = encodeURIComponent(target).replace(/\./g, "%2E");
  return `/proxy?t=${token}&url=${encoded}`;
}

function rewritePlaylist(text, playlistUrl, token = _latestToken) {
  const abs = (u) => new URL(u, playlistUrl).href;
  return text
    .split(/\r?\n/)
    .map((line) => {
      const trimmed = line.trim();
      if (!trimmed) return line;
      if (trimmed.startsWith("#")) {
        return line.replace(
          /URI="([^"]+)"/g,
          (_, u) => `URI="${proxied(abs(u), token)}"`,
        );
      }
      return proxied(abs(trimmed), token);
    })
    .join("\n");
}

/**
 * The page served at /player. The markup, the loading screen and the themed
 * controls live in src/ipc/playerPage.js; this wrapper only binds them to this
 * server's proxy token.
 */
function buildPlayerHtml(config, nonce, token = _latestToken) {
  return buildPlayerPage(
    { ...config, subtitleLang: "ar" },
    { token, nonce },
  );
}

const MAX_SUBTITLE_BYTES = 2 * 1024 * 1024;

/**
 * http(s) only, without the public-address check.
 * Used for a stream that comes from the viewer's own playlist: a LAN or
 * loopback address is theirs, and the renderer can only reach these URLs
 * through a channel that exists in a playlist they imported.
 */
function parseHttpUrl(value) {
  const parsed = new URL(String(value));
  if (parsed.protocol !== "https:" && parsed.protocol !== "http:") {
    throw new Error("Blocked protocol");
  }
  return parsed;
}

/** SRT (and any cue list without a WebVTT header) → WebVTT, which is what a
 *  <track> element is guaranteed to render. */
function toWebVtt(text) {
  const body = text.replace(/^\uFEFF/, "");
  if (/^\s*WEBVTT/i.test(body)) return body;
  return (
    "WEBVTT\n\n" +
    body
      .replace(/\r\n|\r/g, "\n")
      .replace(
        /(\d{1,3}:\d{2}:\d{2}),(\d{1,3})/g,
        (_, clock, millis) => `${clock}.${millis.padEnd(3, "0")}`,
      )
  );
}

async function proxyRequest(
  target,
  req,
  res,
  config,
  hops = 0,
  isSubtitle = config.subtitleUrls?.has(target) === true,
) {
  let targetUrl;
  try {
    targetUrl = config.allowPrivate
      ? parseHttpUrl(target)
      : await assertPublicUrl(target);
  } catch {
    res.writeHead(403);
    res.end();
    return;
  }

  // A subtitle is not the stream: it lives on another host, it is small, and it
  // must never carry the stream's headers or trigger the expiry handler.
  const lib = targetUrl.protocol === "https:" ? https : http;
  const headers = isSubtitle
    ? { "User-Agent": USER_AGENT, Accept: "*/*", "Accept-Encoding": "identity" }
    : {
        "User-Agent": USER_AGENT,
        Accept: "*/*",
        "Accept-Encoding": "identity",
        ...config.headers,
      };
  // A provider that forbids the Referer must never receive one.
  if (!isSubtitle && !("Referer" in config.headers) && !("referer" in config.headers)) {
    delete headers.Referer;
    delete headers.referer;
  }
  if (req.headers.range && !isSubtitle) headers.Range = req.headers.range;

  const proxyReq = lib.request(
    {
      hostname: targetUrl.hostname,
      port: targetUrl.port || undefined,
      path: targetUrl.pathname + targetUrl.search,
      method: "GET",
      headers,
      agent: lib === https ? agents.https : agents.http,
    },
    (proxyRes) => {
      const status = proxyRes.statusCode || 502;

      if (status >= 300 && status < 400 && proxyRes.headers.location) {
        proxyRes.resume();
        if (!config.followRedirects && !isSubtitle) {
          // Never follow: AlooyTV redirects to a decoy video.
          res.writeHead(502, { "Content-Type": "text/plain" });
          res.end("redirect blocked");
          return;
        }
        if (hops < 8) {
          proxyRequest(
            new URL(proxyRes.headers.location, target).href,
            req,
            res,
            config,
            hops + 1,
            isSubtitle,
          );
          return;
        }
      }

      // Multiple segments can fail together. Notify once for this player, even
      // if the rejection came from the final CDN after a redirect.
      if (!isSubtitle && (status === 401 || status === 403) && !config.expired && _onExpired) {
        config.expired = true;
        try {
          _onExpired({ token: config.token });
        } catch {
          // notification is best-effort
        }
      }

      const contentType = String(proxyRes.headers["content-type"] || "");
      const isPlaylist =
        /\.m3u8(\?|$)/i.test(targetUrl.pathname + targetUrl.search) ||
        /mpegurl/i.test(contentType);

      if (isPlaylist && status === 200) {
        const chunks = [];
        let size = 0;
        proxyRes.on("data", (chunk) => {
          size += chunk.length;
          if (size > MAX_TEXT_BYTES) {
            proxyReq.destroy();
            return;
          }
          chunks.push(chunk);
        });
        proxyRes.on("end", () => {
          if (size > MAX_TEXT_BYTES) {
            res.writeHead(502);
            res.end();
            return;
          }
          const text = Buffer.concat(chunks).toString("utf8");
          let out = text;
          try {
            if (text.trimStart().startsWith("#EXTM3U")) {
              out = rewritePlaylist(text, target, config.token);
            }
          } catch {
            res.writeHead(502);
            res.end();
            return;
          }
          res.writeHead(200, {
            "Content-Type": "application/vnd.apple.mpegurl",
            "Cache-Control": "no-store",
            "X-Content-Type-Options": "nosniff",
          });
          res.end(out);
        });
        proxyRes.on("error", () => {
          if (!res.headersSent) res.writeHead(502);
          res.end();
        });
        return;
      }

      if (isSubtitle && status === 200) {
        const chunks = [];
        let size = 0;
        proxyRes.on("data", (chunk) => {
          size += chunk.length;
          if (size > MAX_SUBTITLE_BYTES) {
            proxyReq.destroy();
            return;
          }
          chunks.push(chunk);
        });
        proxyRes.on("end", () => {
          if (size > MAX_SUBTITLE_BYTES) {
            res.writeHead(502, { "Content-Type": "text/plain" });
            res.end("subtitle too large");
            return;
          }
          res.writeHead(200, {
            "Content-Type": "text/vtt; charset=utf-8",
            "Cache-Control": "no-store",
            "X-Content-Type-Options": "nosniff",
          });
          res.end(toWebVtt(Buffer.concat(chunks).toString("utf8")));
        });
        proxyRes.on("error", () => {
          if (!res.headersSent) res.writeHead(502);
          res.end();
        });
        return;
      }

      const passHeaders = {};
      for (const name of [
        "content-type",
        "content-length",
        "content-range",
        "accept-ranges",
        "last-modified",
        "etag",
      ]) {
        if (proxyRes.headers[name]) passHeaders[name] = proxyRes.headers[name];
      }
      // Some hosts label a real MP4 as image/jpeg; Chromium refuses that inside
      // <video>, so the resolved content type wins over the origin's.
      if (config.contentType) passHeaders["content-type"] = config.contentType;
      passHeaders["Cache-Control"] = "no-store";
      passHeaders["X-Content-Type-Options"] = "nosniff";
      // Never forward Content-Disposition: the player session blocks downloads
      // and the browser would treat the stream as a file.
      res.writeHead(status, passHeaders);
      proxyRes.pipe(res);
    },
  );
  proxyReq.on("error", () => {
    if (!res.headersSent) res.writeHead(502);
    res.end();
  });
  proxyReq.setTimeout(20000, () => proxyReq.destroy());
  res.on("close", () => proxyReq.destroy());
  proxyReq.end();
}

let _hlsJs = null;
function loadHlsJs() {
  if (_hlsJs) return _hlsJs;
  _hlsJs = fs.readFileSync(require.resolve("hls.js/dist/hls.min.js"));
  return _hlsJs;
}

function getServer() {
  if (_server) return Promise.resolve(_server);
  return new Promise((resolve, reject) => {
    const server = http.createServer((req, res) => {
      const port = server.address()?.port;
      if (req.method !== "GET" || req.headers.host !== `127.0.0.1:${port}`) {
        res.writeHead(403);
        res.end();
        return;
      }
      const url = new URL(req.url, "http://127.0.0.1");
      // Every route needs the token of a live player page: the token is the
      // only thing that ties a request to the stream it was minted for.
      const token = url.searchParams.get("t") || "";
      if (!_streams.has(token)) {
        res.writeHead(403);
        res.end();
        return;
      }

      if (url.pathname === "/player") {
        const config = _streams.get(token);
        if (!config) {
          res.writeHead(404, { "Content-Type": "text/plain" });
          res.end("player session closed");
          return;
        }
        const nonce = crypto.randomBytes(16).toString("base64");
        res.writeHead(200, {
          "Content-Type": "text/html; charset=utf-8",
          "Cache-Control": "no-store",
          "X-Content-Type-Options": "nosniff",
          "Referrer-Policy": "no-referrer",
          "Content-Security-Policy":
            `default-src 'none'; script-src 'self' 'nonce-${nonce}'; ` +
            "style-src 'unsafe-inline'; media-src 'self' blob:; " +
            "connect-src 'self'; worker-src blob:; img-src 'self' data:",
        });
        res.end(buildPlayerHtml(config, nonce, token));
        return;
      }

      if (url.pathname === "/hls.js") {
        let script;
        try {
          script = loadHlsJs();
        } catch (e) {
          console.error("[arabic] hls.js not found:", e.message);
          res.writeHead(500, { "Content-Type": "text/plain" });
          res.end("hls.js missing");
          return;
        }
        res.writeHead(200, {
          "Content-Type": "application/javascript",
          "Cache-Control": "private, max-age=86400",
          "X-Content-Type-Options": "nosniff",
        });
        res.end(script);
        return;
      }

      if (url.pathname === "/proxy") {
        const target = url.searchParams.get("url");
        const config = _streams.get(url.searchParams.get("t"));
        if (!target || !config) {
          res.writeHead(config ? 400 : 403);
          res.end();
          return;
        }
        proxyRequest(target, req, res, config);
        return;
      }

      res.writeHead(404);
      res.end();
    });

    server.listen(0, "127.0.0.1", () => {
      _server = server;
      resolve(server);
    });
    server.on("error", reject);
  });
}

const asString = (value, max = 4096) =>
  typeof value === "string" ? value.slice(0, max) : "";

/**
 * Point the local player at a stream.
 * @param {{url: string, kind?: "mp4"|"m3u8", headers?: object, followRedirects?: boolean, startTime?: number, subtitle?: string|null, labels?: object}} args
 * @returns {Promise<{playerUrl: string}>}
 */
async function setPlayerVideo(args = {}) {
  const url = asString(args.url);
  if (!url) throw new Error("Missing stream url");
  // `allowPrivate` is a main-process-only flag (the custom IPTV playlists); the
  // renderer-facing handler never forwards it.
  const allowPrivate = args.allowPrivate === true;
  const check = allowPrivate ? parseHttpUrl : assertPublicUrl;
  await check(url);

  const headers = {};
  for (const [key, value] of Object.entries(args.headers || {})) {
    if (typeof value === "string" && value) headers[key] = value.slice(0, 2048);
  }
  const subtitle = asString(args.subtitle) || null;
  if (subtitle) await check(subtitle);

  // The source's own subtitle tracks: they are timed for this exact file, so
  // they are offered next to the app's searched subtitles.
  const subtitles = [];
  for (const entry of Array.isArray(args.subtitles) ? args.subtitles.slice(0, 40) : []) {
    const entryUrl = asString(entry?.url ?? entry);
    if (!entryUrl || entryUrl === subtitle) continue;
    try {
      await check(entryUrl);
    } catch {
      continue;
    }
    subtitles.push({
      url: entryUrl,
      lang: asString(entry?.lang ?? entry?.language, 12) || "und",
      label: asString(entry?.label, 40),
    });
  }

  // Only media types are ever forced; anything else is ignored.
  const rawType = asString(args.contentType, 80);
  const contentType = /^(?:video|audio)\/[a-z0-9.+-]+$/i.test(rawType) ? rawType : null;

  const qualities = [];
  for (const [index, entry] of (Array.isArray(args.qualities) ? args.qualities.slice(0, 8) : []).entries()) {
    const entryUrl = asString(entry?.url);
    if (!entryUrl) continue;
    try {
      await check(entryUrl);
    } catch {
      continue;
    }
    // `slot` is the entry's index in what the resolver returned, so the page
    // that started this stream can map a quality switch back to a file even
    // when an entry was dropped here.
    qualities.push({
      label: asString(entry?.label, 40) || "Quality",
      url: entryUrl,
      slot: index,
    });
  }

  const token = crypto.randomBytes(18).toString("hex");
  _streams.set(token, {
    token,
    url,
    kind: args.kind === "m3u8" ? "m3u8" : "mp4",
    headers,
    allowPrivate,
    followRedirects: args.followRedirects !== false,
    startTime: Number.isFinite(Number(args.startTime))
      ? Math.max(0, Number(args.startTime))
      : 0,
    subtitle,
    subtitles,
    subtitleUrls: new Set(
      [subtitle, ...subtitles.map((entry) => entry.url)].filter(Boolean),
    ),
    qualities,
    contentType,
    // The renderer translates the player page and selects its accent; unknown
    // or oversized values are dropped and the red default is used instead.
    labels: cleanLabels(args.labels),
    accent: /^#[0-9a-f]{6}$/i.test(args.accent || "") ? args.accent : null,
    language: typeof args.language === "string" ? args.language.slice(0, 12) : null,
  });
  // Old pages are not reachable any more; keep the newest handful.
  for (const old of _streams.keys()) {
    if (_streams.size <= MAX_STREAMS) break;
    if (old !== token) _streams.delete(old);
  }
  _latestToken = token;

  const server = await getServer();
  return {
    playerUrl: `http://127.0.0.1:${server.address().port}/player?t=${token}`,
  };
}

/** Drop the player page of a stream that is not going to be shown. */
function closePlayer(token) {
  if (typeof token !== "string" || !token) return false;
  return _streams.delete(token);
}

module.exports = {
  setPlayerVideo,
  closePlayer,
  setExpiredHandler,
  // exported for tests
  _internal: { rewritePlaylist, proxied, buildPlayerHtml },
};
