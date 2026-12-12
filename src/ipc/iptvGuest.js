// A separate in-memory partition for the official NgoLiveTV embed. Unlike
// persist:player, it does not capture media URLs or rewrite response headers.
const { BASE, parseEmbed } = require("./iptvCatalog");

const IPTV_PARTITION = "iptv";
const configured = new WeakSet();
const PLAYER_SCRIPTS = new Set([
  "/npm/hls.js@1/dist/hls.min.js",
  "/npm/disable-devtool@latest",
]);

function canRequestInGuest(value, type) {
  if (type === "mainFrame") return !!parseEmbed(value);
  if (value === "about:blank") return type === "subFrame";
  try {
    const url = new URL(value);
    if (url.username || url.password) return false;
    if (url.origin === BASE) {
      if (type === "subFrame") return url.protocol === "https:" && url.pathname.startsWith("/cdn-cgi/");
      return ["https:", "blob:"].includes(url.protocol);
    }
    if (url.protocol === "data:") return type === "image" || type === "font";
    // Channel logos and the page's own styling assets come from the open web.
    if (url.protocol === "https:" && (type === "image" || type === "font")) return true;
    // The embed includes these public script dependencies; allow scripts only,
    // never guest documents, other packages or analytics on the CDN.
    return type === "script" && url.origin === "https://cdn.jsdelivr.net" && PLAYER_SCRIPTS.has(url.pathname);
  } catch {
    return false;
  }
}

function configure(sess) {
  if (configured.has(sess)) return;
  configured.add(sess);
  const fullscreenOnly = (_contents, permission) => permission === "fullscreen";
  sess.setPermissionCheckHandler(fullscreenOnly);
  sess.setPermissionRequestHandler((contents, permission, callback) => callback(fullscreenOnly(contents, permission)));
  sess.on("will-download", (event) => event.preventDefault());
  sess.webRequest.onBeforeRequest({ urls: ["<all_urls>"] }, ({ url, resourceType }, callback) => {
    callback({ cancel: !canRequestInGuest(url, resourceType) });
  });
}

function attach(wc) {
  wc.setWindowOpenHandler(() => ({ action: "deny" }));
  // Channel changes are initiated by the host replacing the guest, not by a
  // link, client-side redirect or HTTP redirect inside its main document.
  wc.on("will-navigate", (event) => event.preventDefault());
  wc.on("will-redirect", (event) => {
    if (event.isMainFrame !== false) event.preventDefault();
  });
}

module.exports = { IPTV_PARTITION, canRequestInGuest, configure, attach };
