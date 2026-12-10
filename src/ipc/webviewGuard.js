// ── Webview / player-URL guard ───────────────────────────────────────────────
// The renderer can attach a <webview> and open a pop-out window. Both are
// powerful: a webview can load any URL and inherit a session, and the old code
// only used `will-attach-webview` to trigger lazy session setup, so nothing
// validated `src` or stripped dangerous webPreferences.
//
// This module is the single place that decides what a player may load:
//   • only http(s) (plus about:blank for the parked state)
//   • never a private / loopback host
//   • node integration, webSecurity, preload and friends are always removed
//   • the partition must be one the app owns
//
// CommonJS on purpose: the main process cannot load .mjs from inside an asar
// (see test/packaging.test.mjs).

const { session } = require("electron");

// Hosts the app's own sources are known to use. Unknown hosts are still
// allowed when they are public https origins, because providers change domains
// often; the check that matters is the scheme / private-address one.
const KNOWN_PLAYER_HOSTS = [
  "bingeapi.st",
  "vidsrc.sh",
  "embed.vidsrc.pk",
  "vidlink.pro",
  "vixsrc.to",
  "vidfast.vc",
  "aether.ist",
  "vidrift.net",
  "vidrift.in",
  "vidnest.fun",
  "devideosrc.co",
  "frembed.rest",
  "kinohub.vip",
  "hianime.fm",
  "hianime.to",
  "cinamana.online",
  "akwam.ss",
  "alooy-tv.xyz",
  "wecima.sbs",
  "mycima.house",
  "faselhdx.life",
  "lodynet.watch",
  "shahied-4u.net",
  "youtube.com",
  "youtube-nocookie.com",
];

const ALLOWED_PARTITIONS = new Set(["persist:player", "persist:trailer"]);

// webPreferences that must never reach a guest page.
const FORBIDDEN_PREFERENCES = [
  "nodeIntegration",
  "nodeIntegrationInSubFrames",
  "nodeIntegrationInWorker",
  "webSecurity",
  "allowRunningInsecureContent",
  "experimentalFeatures",
  "enableBlinkFeatures",
  "webviewTag",
  "disableHtmlFullscreenWindowResize",
  "preload",
  "preloadURL",
  "additionalArguments",
  "affinity",
  "enableRemoteModule",
];

const isPrivateHost = (hostname) => {
  const host = String(hostname || "").toLowerCase();
  if (!host) return true;
  if (host === "localhost" || host.endsWith(".localhost")) return true;
  if (host.endsWith(".local") || host.endsWith(".internal")) return true;
  if (host === "::1" || host === "[::1]") return true;
  const ipv4 = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(host);
  if (ipv4) {
    const [a, b] = [Number(ipv4[1]), Number(ipv4[2])];
    if (a === 127 || a === 10 || a === 0) return true;
    if (a === 192 && b === 168) return true;
    if (a === 172 && b >= 16 && b <= 31) return true;
    if (a === 169 && b === 254) return true;
  }
  return false;
};

/**
 * @param {string} url
 * @returns {{ok: boolean, reason?: string, known?: boolean}}
 */
function inspectUrl(url) {
  if (url === "about:blank") return { ok: true, known: true };
  let parsed;
  try {
    parsed = new URL(String(url));
  } catch {
    return { ok: false, reason: "invalid-url" };
  }
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    return { ok: false, reason: `scheme:${parsed.protocol}` };
  }
  if (isPrivateHost(parsed.hostname)) {
    return { ok: false, reason: "private-host" };
  }
  const host = parsed.hostname.toLowerCase();
  const known = KNOWN_PLAYER_HOSTS.some(
    (entry) => host === entry || host.endsWith(`.${entry}`),
  );
  return { ok: true, known };
}

/**
 * Validate and harden a webview attachment.
 * @returns {{ok: boolean, reason?: string}}
 */
function inspectAttachment(params = {}, webPreferences = {}) {
  const verdict = inspectUrl(params.src);
  if (!verdict.ok) return verdict;
  const partition = webPreferences.partition ?? params.partition;
  if (partition && !ALLOWED_PARTITIONS.has(partition)) {
    return { ok: false, reason: `partition:${partition}` };
  }
  return { ok: true, known: verdict.known };
}

/** Strip every preference a guest page must not have. */
function sanitizePreferences(webPreferences = {}) {
  for (const key of FORBIDDEN_PREFERENCES) {
    if (key in webPreferences) delete webPreferences[key];
  }
  webPreferences.contextIsolation = true;
  // `sandbox` is deliberately left alone: the <webview> tag decides it per
  // source, and one provider refuses to start inside a sandboxed frame.
  webPreferences.webviewTag = false;
  webPreferences.spellcheck = false;
  return webPreferences;
}

/**
 * Deny every permission request in a session. `fullscreen` is the one
 * exception: providers use the Fullscreen API for their own button and the app
 * already intercepts enter/leave-html-full-screen.
 */
function denyPermissions(sess) {
  try {
    sess.setPermissionRequestHandler((_wc, permission, callback) => {
      callback(permission === "fullscreen");
    });
    sess.setPermissionCheckHandler((_wc, permission) => permission === "fullscreen");
  } catch {}
}

module.exports = {
  KNOWN_PLAYER_HOSTS,
  inspectUrl,
  inspectAttachment,
  sanitizePreferences,
  denyPermissions,
  isPrivateHost,
};
