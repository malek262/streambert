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
  qualities: [],
  contentType: null,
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
  // Direct MP4 variants offered by the provider (one per quality)
  const qualities = (config.qualities || [])
    .filter((entry) => entry && typeof entry.url === "string" && entry.url)
    .map((entry) => ({ label: String(entry.label || "Quality"), url: entry.url }));

  return `<!DOCTYPE html>
<html><head><meta charset="utf-8">
<style>
*{margin:0;padding:0;box-sizing:border-box}
html,body{width:100%;height:100%;background:#000;overflow:hidden}
video{width:100%;height:100%;object-fit:contain;display:block}
.qwrap{position:fixed;top:12px;right:12px;z-index:10;font-family:system-ui,-apple-system,"Segoe UI",sans-serif}
.qbtn{background:rgba(0,0,0,.62);color:#fff;border:1px solid rgba(255,255,255,.18);border-radius:8px;padding:6px 12px;font-size:12px;font-weight:600;cursor:pointer}
.qbtn:hover{background:rgba(0,0,0,.85)}
.qmenu{margin-top:6px;background:rgba(12,12,12,.96);border:1px solid rgba(255,255,255,.18);border-radius:10px;padding:4px;display:flex;flex-direction:column;gap:2px;min-width:120px}
.qmenu[hidden]{display:none}
.qitem{background:none;border:none;color:#d8d8d8;text-align:left;padding:7px 10px;font-size:12px;border-radius:6px;cursor:pointer}
.qitem:hover{background:rgba(255,255,255,.1);color:#fff}
.qitem--active{color:#fff;background:rgba(229,9,20,.35)}
</style>
</head><body>
<video id="v" controls playsinline autoplay>${track}</video>
<div id="qwrap" class="qwrap" hidden>
  <button id="qbtn" class="qbtn" type="button"><span id="qlabel">Auto</span></button>
  <div id="qmenu" class="qmenu" hidden></div>
</div>
<script nonce="${nonce}" src="/hls.js?t=${_token}"></script>
<script nonce="${nonce}">
  const video = document.getElementById('v');
  const token = ${jsonForScript(_token)};
  const proxyFor = (u) => '/proxy?t=' + token + '&url=' + encodeURIComponent(u).replace(/[.]/g, '%2E');
  const src = proxyFor(${jsonForScript(config.url || "")});
  const isHls = ${jsonForScript(isHls)};
  const startTime = ${start};
  const qualities = ${jsonForScript(qualities)};

  const qwrap = document.getElementById('qwrap');
  const qbtn = document.getElementById('qbtn');
  const qmenu = document.getElementById('qmenu');
  const qlabel = document.getElementById('qlabel');

  function buildMenu(items, activeIndex, onPick) {
    qmenu.innerHTML = '';
    items.forEach((item, index) => {
      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'qitem' + (index === activeIndex ? ' qitem--active' : '');
      button.textContent = item.label;
      button.addEventListener('click', () => {
        qmenu.hidden = true;
        onPick(item, index);
      });
      qmenu.appendChild(button);
    });
    // a single option is not a choice
    qwrap.hidden = items.length < 2;
  }

  qbtn.addEventListener('click', () => { qmenu.hidden = !qmenu.hidden; });
  document.addEventListener('click', (event) => {
    if (!qwrap.contains(event.target)) qmenu.hidden = true;
  });

  if (isHls && window.Hls && Hls.isSupported()) {
    const hls = new Hls({ autoStartLoad: false });
    hls.loadSource(src);
    hls.attachMedia(video);
    hls.on(Hls.Events.MANIFEST_PARSED, () => {
      hls.startLevel = hls.levels.length - 1;
      hls.startLoad(startTime > 0 ? startTime : -1);
      video.play().catch(() => {});
      const items = [{ label: 'Auto', level: -1 }].concat(
        hls.levels.map((level, index) => ({
          label: level.height
            ? level.height + 'p'
            : Math.max(1, Math.round((level.bitrate || 0) / 1000)) + ' kbps',
          level: index,
        })),
      );
      buildMenu(items, 0, (item) => {
        hls.currentLevel = item.level;
        qlabel.textContent = item.label;
      });
    });
    hls.on(Hls.Events.LEVEL_SWITCHED, (_event, data) => {
      if (hls.autoLevelEnabled) {
        qlabel.textContent = 'Auto';
        return;
      }
      const level = hls.levels[data.level];
      qlabel.textContent = level && level.height ? level.height + 'p' : 'Auto';
    });
    hls.on(Hls.Events.ERROR, (_event, data) => {
      if (data && data.fatal) { try { hls.destroy(); } catch (err) {} }
    });
  } else {
    video.src = src;
    if (startTime > 0) {
      video.addEventListener('loadedmetadata', () => { video.currentTime = startTime; }, { once: true });
    }
    video.play().catch(() => {});

    if (qualities.length > 1) {
      let active = Math.max(0, qualities.findIndex((entry) => entry.url === ${jsonForScript(config.url || "")}));
      qlabel.textContent = qualities[active] ? qualities[active].label : 'Auto';
      buildMenu(qualities, active, (item, index) => {
        const resumeAt = video.currentTime;
        active = index;
        qlabel.textContent = item.label;
        video.src = proxyFor(item.url);
        video.addEventListener('loadedmetadata', () => {
          video.currentTime = resumeAt;
          video.play().catch(() => {});
        }, { once: true });
      });
    }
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
      // Some hosts label a real MP4 as image/jpeg; Chromium refuses that inside
      // <video>, so the resolved content type wins over the origin's.
      if (_current.contentType) passHeaders["content-type"] = _current.contentType;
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

  // Only media types are ever forced; anything else is ignored.
  const rawType = asString(args.contentType, 80);
  const contentType = /^(?:video|audio)\/[a-z0-9.+-]+$/i.test(rawType) ? rawType : null;

  const qualities = [];
  for (const entry of Array.isArray(args.qualities) ? args.qualities.slice(0, 8) : []) {
    const entryUrl = asString(entry?.url);
    if (!entryUrl) continue;
    try {
      await assertPublicUrl(entryUrl);
    } catch {
      continue;
    }
    qualities.push({ label: asString(entry?.label, 40) || "Quality", url: entryUrl });
  }

  _current = {
    url,
    kind: args.kind === "m3u8" ? "m3u8" : "mp4",
    headers,
    followRedirects: args.followRedirects !== false,
    startTime: Number.isFinite(Number(args.startTime))
      ? Math.max(0, Number(args.startTime))
      : 0,
    subtitle,
    qualities,
    contentType,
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
