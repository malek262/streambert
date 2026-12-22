// ── HTTP layer for the title-resolved source tier ────────────────────────────
// Plain node http/https (no Electron dependency) so the resolvers can be smoke
// tested outside Electron. Browser-like headers, a per-request cookie jar, an
// SSRF guard and an opt-out for redirect following (AlooyTV serves a decoy
// video when the MP4 request is redirected).

const http = require("http");
const https = require("https");
const net = require("net");
const dns = require("dns").promises;

const USER_AGENT =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";

const MAX_TEXT_BYTES = 6 * 1024 * 1024;
const DEFAULT_TIMEOUT = 20000;

const agents = {
  https: new https.Agent({ keepAlive: true, maxSockets: 8 }),
  http: new http.Agent({ keepAlive: true, maxSockets: 8 }),
};

// ── SSRF guard ───────────────────────────────────────────────────────────────

function isPrivateIp(ip) {
  if (net.isIPv4(ip)) {
    const [a, b] = ip.split(".").map(Number);
    return (
      a === 0 ||
      a === 10 ||
      a === 127 ||
      (a === 100 && b >= 64 && b <= 127) ||
      (a === 169 && b === 254) ||
      (a === 172 && b >= 16 && b <= 31) ||
      (a === 192 && b === 168) ||
      a >= 224
    );
  }
  if (net.isIPv6(ip)) {
    const lower = ip.toLowerCase();
    const mapped = lower.match(/^::ffff:(\d+\.\d+\.\d+\.\d+)$/);
    if (mapped) return isPrivateIp(mapped[1]);
    return (
      lower === "::" ||
      lower === "::1" ||
      lower.startsWith("fc") ||
      lower.startsWith("fd") ||
      /^fe[89ab]/.test(lower)
    );
  }
  return true;
}

async function assertPublicUrl(urlStr) {
  let parsed;
  try {
    parsed = new URL(urlStr);
  } catch {
    throw new Error("Invalid url");
  }
  if (parsed.protocol !== "https:" && parsed.protocol !== "http:") {
    throw new Error("Blocked protocol");
  }
  const host = parsed.hostname.replace(/^\[|\]$/g, "");
  if (net.isIP(host)) {
    if (isPrivateIp(host)) throw new Error("Blocked address");
    return parsed;
  }
  if (host === "localhost" || host.endsWith(".localhost")) {
    throw new Error("Blocked address");
  }
  const addresses = await dns.lookup(host, { all: true });
  if (!addresses.length || addresses.some((a) => isPrivateIp(a.address))) {
    throw new Error("Blocked address");
  }
  return parsed;
}

// ── Cookie jar ───────────────────────────────────────────────────────────────

function createCookieJar() {
  return new Map(); // host -> Map(name -> value)
}

function storeCookies(jar, url, setCookie) {
  if (!jar || !setCookie) return;
  let host;
  try {
    host = new URL(url).hostname;
  } catch {
    return;
  }
  const forHost = jar.get(host) || new Map();
  for (const raw of [].concat(setCookie)) {
    const [pair] = String(raw).split(";");
    const idx = pair.indexOf("=");
    if (idx < 0) continue;
    forHost.set(pair.slice(0, idx).trim(), pair.slice(idx + 1).trim());
  }
  jar.set(host, forHost);
}

function cookieHeader(jar, url) {
  if (!jar) return null;
  let host;
  try {
    host = new URL(url).hostname;
  } catch {
    return null;
  }
  const forHost = jar.get(host);
  if (!forHost || !forHost.size) return null;
  return [...forHost.entries()].map(([k, v]) => `${k}=${v}`).join("; ");
}

// ── Requests ─────────────────────────────────────────────────────────────────

function requestOnce(urlStr, options) {
  const {
    method = "GET",
    headers = {},
    body = null,
    timeoutMs = DEFAULT_TIMEOUT,
    maxBytes = MAX_TEXT_BYTES,
    discardBody = false,
  } = options;

  return new Promise((resolve, reject) => {
    let parsed;
    try {
      parsed = new URL(urlStr);
    } catch {
      reject(new Error(`invalid url: ${urlStr}`));
      return;
    }
    const lib = parsed.protocol === "http:" ? http : https;
    const req = lib.request(
      {
        hostname: parsed.hostname,
        port: parsed.port || undefined,
        path: parsed.pathname + parsed.search,
        method,
        headers: { "Accept-Encoding": "identity", ...headers },
        agent: lib === https ? agents.https : agents.http,
      },
      (res) => {
        // Health / domain probes only need the status line and the headers
        // (including Set-Cookie, so the probe still warms the session).
        if (discardBody) {
          res.resume();
          resolve({
            status: res.statusCode || 0,
            headers: res.headers,
            body: Buffer.alloc(0),
          });
          return;
        }
        const chunks = [];
        let size = 0;
        res.on("data", (chunk) => {
          size += chunk.length;
          if (size > maxBytes) {
            req.destroy(Object.assign(new Error("response too large"), { status: res.statusCode }));
            return;
          }
          chunks.push(chunk);
        });
        res.on("end", () =>
          resolve({
            status: res.statusCode || 0,
            headers: res.headers,
            body: Buffer.concat(chunks),
          }),
        );
        res.on("error", reject);
      },
    );
    req.on("error", reject);
    req.setTimeout(timeoutMs, () => {
      req.destroy(new Error("timeout"));
    });
    if (body) req.write(body);
    req.end();
  });
}

// Node rejects header values that contain non-ASCII characters, and several of
// these sites use Arabic slugs in their URLs (Referer / Origin).
function safeHeaderValue(value) {
  return String(value).replace(/[^\x20-\x7E]/g, (ch) => encodeURIComponent(ch));
}

function safeHeaders(headers) {
  const out = {};
  for (const [key, value] of Object.entries(headers || {})) {
    if (value == null) continue;
    out[key] = safeHeaderValue(value);
  }
  return out;
}

/**
 * Perform a request with browser-like headers.
 * @param {string} urlStr
 * @param {object} [options]
 * @param {boolean} [options.followRedirects=true]
 * @param {Map} [options.jar] cookie jar shared across a resolve run
 * @returns {Promise<{status: number, headers: object, body: string, url: string}>}
 */
async function request(urlStr, options = {}) {
  const {
    followRedirects = true,
    maxRedirects = 5,
    jar = null,
    timeoutMs = DEFAULT_TIMEOUT,
    maxBytes = MAX_TEXT_BYTES,
    headers: extraHeaders = {},
    body: initialBody = null,
    discardBody = false,
  } = options;

  let url = urlStr;
  let method = options.method || "GET";
  let body = initialBody;

  for (let hop = 0; hop <= maxRedirects; hop++) {
    await assertPublicUrl(url);
    const headers = safeHeaders({
      "User-Agent": USER_AGENT,
      Accept: "*/*",
      "Accept-Language": "ar,en-US;q=0.9,en;q=0.8",
      ...extraHeaders,
    });
    const cookie = cookieHeader(jar, url);
    if (cookie) headers.Cookie = cookie;

    const res = await requestOnce(url, {
      method,
      headers,
      body,
      timeoutMs,
      maxBytes,
      discardBody,
    });
    storeCookies(jar, url, res.headers["set-cookie"]);

    const isRedirect =
      res.status >= 300 && res.status < 400 && res.headers.location;
    if (isRedirect && followRedirects) {
      url = new URL(res.headers.location, url).href;
      if (method === "POST" && res.status !== 307 && res.status !== 308) {
        method = "GET";
        body = null;
        delete extraHeaders["Content-Type"];
      }
      continue;
    }

    return {
      status: res.status,
      headers: res.headers,
      body: res.body.toString("utf8"),
      url,
    };
  }
  throw new Error("too many redirects");
}

async function getText(url, options = {}) {
  const res = await request(url, options);
  if (res.status < 200 || res.status >= 300) {
    const error = new Error(`HTTP ${res.status} from ${url}`);
    error.status = res.status;
    error.url = res.url;
    throw error;
  }
  return res.body;
}

async function getJson(url, options = {}) {
  const text = await getText(url, {
    ...options,
    headers: { Accept: "application/json, text/plain, */*", ...(options.headers || {}) },
  });
  return JSON.parse(text);
}

function formBody(form) {
  return new URLSearchParams(form).toString();
}

async function postForm(url, form, options = {}) {
  return request(url, {
    ...options,
    method: "POST",
    body: formBody(form),
    headers: {
      "Content-Type": "application/x-www-form-urlencoded; charset=UTF-8",
      ...(options.headers || {}),
    },
  });
}

async function postJson(url, payload, options = {}) {
  return request(url, {
    ...options,
    method: "POST",
    body: JSON.stringify(payload),
    headers: {
      "Content-Type": "application/json",
      Accept: "application/json",
      ...(options.headers || {}),
    },
  });
}

module.exports = {
  USER_AGENT,
  MAX_TEXT_BYTES,
  assertPublicUrl,
  createCookieJar,
  request,
  getText,
  getJson,
  postForm,
  postJson,
  formBody,
};
