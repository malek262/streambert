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

let _server = null;
const _token = crypto.randomBytes(24).toString("hex");

// Stream tokens expire (24 h on downet/dl365s, ~6 h on Vinovo, per-request and
// IP-bound on FaselHD's CDN). When the origin rejects the media request the
// renderer re-resolves instead of leaving a dead player on screen.
let _onExpired = null;
let _lastExpiredUrl = null;

function setExpiredHandler(handler) {
  _onExpired = typeof handler === "function" ? handler : null;
}

let _current = {
  url: null,
  kind: "mp4",
  headers: {},
  followRedirects: true,
  startTime: 0,
  subtitle: null,
};

const agents = {
  https: new https.Agent({ keepAlive: true, maxSockets: 8 }),
  http: new http.Agent({ keepAlive: true, maxSockets: 8 }),
};

// Dots are escaped so the app's "*://*/*.m3u8*" interception does not treat the
// local proxy URL as a captured stream.
function proxied(target) {
  const encoded = encodeURIComponent(target).replace(/\./g, "%2E");
  return `/proxy?t=${_token}&url=${encoded}`;
}

function escapeHtmlAttr(value) {
  return String(value)
    .replace(/&/g, "&amp;")
    .replace(/"/g, "&quot;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;");
}

function jsonForScript(value) {
  return JSON.stringify(value)
    .replace(/</g, "\\u003c")
    .replace(/[\u2028\u2029]/g, "");
}

function rewritePlaylist(text, playlistUrl) {
  const abs = (u) => new URL(u, playlistUrl).href;
  return text
    .split(/\r?\n/)
    .map((line) => {
      const trimmed = line.trim();
      if (!trimmed) return line;
      if (trimmed.startsWith("#")) {
        return line.replace(/URI="([^"]+)"/g, (_, u) => `URI="${proxied(abs(u))}"`);
      }
      return proxied(abs(trimmed));
    })
    .join("\n");
}

function buildPlayerHtml(config, nonce) {
  const isHls = config.kind === "m3u8";
  const track = config.subtitle
    ? `<track kind="subtitles" src="${escapeHtmlAttr(proxied(config.subtitle))}" srclang="ar" label="Subtitles" default>`
    : "";
  const start = Number.isFinite(Number(config.startTime))
    ? Number(config.startTime)
    : 0;
  return `<!DOCTYPE html>
<html><head><meta charset="utf-8">
<style>*{margin:0;padding:0;box-sizing:border-box}html,body{width:100%;height:100%;background:#000;overflow:hidden}video{width:100%;height:100%;object-fit:contain;display:block}</style>
</head><body>
<video id="v" controls playsinline autoplay>${track}</video>
<script nonce="${nonce}" src="/hls.js?t=${_token}"></script>
<script nonce="${nonce}">
  const video = document.getElementById('v');
  const src = ${jsonForScript(proxied(config.url || ""))};
  const isHls = ${jsonForScript(isHls)};
  const startTime = ${start};
  if (isHls && window.Hls && Hls.isSupported()) {
    const hls = new Hls({ autoStartLoad: false });
    hls.loadSource(src);
    hls.attachMedia(video);
    hls.on(Hls.Events.MANIFEST_PARSED, () => {
      hls.startLevel = hls.levels.length - 1;
      hls.startLoad(startTime > 0 ? startTime : -1);
      video.play().catch(() => {});
    });
    hls.on(Hls.Events.ERROR, (_e, data) => {
      if (data && data.fatal) { try { hls.destroy(); } catch (err) {} }
    });
  } else {
    video.src = src;
    if (startTime > 0) {
      video.addEventListener('loadedmetadata', () => { video.currentTime = startTime; }, { once: true });
    }
    video.play().catch(() => {});
  }
</script>
</body></html>`;
}

async function proxyRequest(target, req, res, hops = 0) {
  let targetUrl;
  try {
    targetUrl = await assertPublicUrl(target);
  } catch {
    res.writeHead(403);
    res.end();
    return;
  }

  const lib = targetUrl.protocol === "https:" ? https : http;
  const headers = {
    "User-Agent": USER_AGENT,
    Accept: "*/*",
    "Accept-Encoding": "identity",
    ..._current.headers,
  };
  // A provider that forbids the Referer must never receive one.
  if (!("Referer" in _current.headers) && !("referer" in _current.headers)) {
    delete headers.Referer;
    delete headers.referer;
  }
  if (req.headers.range) headers.Range = req.headers.range;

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
        if (!_current.followRedirects) {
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
            hops + 1,
          );
          return;
        }
      }

      if ((status === 401 || status === 403) && hops === 0 && _onExpired) {
        if (_lastExpiredUrl !== target) {
          _lastExpiredUrl = target;
          try {
            _onExpired({ url: target });
          } catch {
            // notification is best-effort
          }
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
              out = rewritePlaylist(text, target);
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
      const given = Buffer.from(url.searchParams.get("t") || "");
      const want = Buffer.from(_token);
      if (
        given.length !== want.length ||
        !crypto.timingSafeEqual(given, want)
      ) {
        res.writeHead(403);
        res.end();
        return;
      }

      if (url.pathname === "/player") {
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
        res.end(buildPlayerHtml(_current, nonce));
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
        if (!target) {
          res.writeHead(400);
          res.end();
          return;
        }
        proxyRequest(target, req, res);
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
 * @param {{url: string, kind?: "mp4"|"m3u8", headers?: object, followRedirects?: boolean, startTime?: number, subtitle?: string|null}} args
 * @returns {Promise<{playerUrl: string}>}
 */
async function setPlayerVideo(args = {}) {
  const url = asString(args.url);
  if (!url) throw new Error("Missing stream url");
  await assertPublicUrl(url);

  const headers = {};
  for (const [key, value] of Object.entries(args.headers || {})) {
    if (typeof value === "string" && value) headers[key] = value.slice(0, 2048);
  }
  const subtitle = asString(args.subtitle) || null;
  if (subtitle) await assertPublicUrl(subtitle);

  _current = {
    url,
    kind: args.kind === "m3u8" ? "m3u8" : "mp4",
    headers,
    followRedirects: args.followRedirects !== false,
    startTime: Number.isFinite(Number(args.startTime))
      ? Math.max(0, Number(args.startTime))
      : 0,
    subtitle,
  };

  const server = await getServer();
  return {
    playerUrl: `http://127.0.0.1:${server.address().port}/player?t=${_token}`,
  };
}

module.exports = {
  setPlayerVideo,
  setExpiredHandler,
  // exported for tests
  _internal: { rewritePlaylist, proxied, buildPlayerHtml },
};
