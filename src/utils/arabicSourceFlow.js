// ── Renderer-side flow for the title-resolved (Arabic / general) sources ──────
// Keeps the pages thin: resolve in the main process, then either hand the
// stream to the local player server or report that the user has to pick a
// title. FaselHD is special: its m3u8 only exists inside a JW Player config the
// player page builds at runtime, so the page is loaded in the webview first and
// the config is read back from it.

/**
 * Resolve a stream and start the local player for it.
 * @param {object} args  resolve-arabic-source payload
 * @param {{startTime?: number}} [options]
 * @returns {Promise<{ok: boolean, kind?: string, playerUrl?: string, streamUrl?: string,
 *   url?: string, pageUrl?: string|null, matched?: object|null,
 *   needsPicker?: boolean, candidates?: Array, error?: string}>}
 */
export async function resolveArabicFlow(args, { startTime = 0 } = {}) {
  const api = window.electron;
  if (!api?.resolveArabicSource) {
    return { ok: false, error: "Resolver unavailable" };
  }

  const res = await api.resolveArabicSource(args);
  if (!res) return { ok: false, error: "No response from resolver" };
  if (res.needsPicker) {
    return { ok: false, needsPicker: true, candidates: res.candidates || [] };
  }
  if (!res.ok) return { ok: false, error: res.error || "No stream found" };

  if (res.kind === "webview") {
    return {
      ok: true,
      kind: "webview",
      url: res.url,
      pageUrl: res.pageUrl || res.matched?.url || null,
      matched: res.matched || null,
    };
  }

  return startLocalPlayer({
    url: res.url,
    kind: res.kind,
    headers: res.headers || {},
    followRedirects: res.followRedirects !== false,
    startTime,
    qualities: res.qualities || null,
    contentType: res.contentType || null,
    matched: res.matched || null,
  });
}

async function startLocalPlayer({
  url,
  kind,
  headers,
  followRedirects,
  startTime,
  qualities,
  contentType,
  matched,
}) {
  const player = await window.electron.setArabicPlayerVideo({
    url,
    kind,
    headers,
    followRedirects,
    startTime,
    qualities,
    contentType,
  });
  if (!player?.playerUrl) {
    return { ok: false, error: player?.error || "Failed to start local player" };
  }
  return { ok: true, kind, playerUrl: player.playerUrl, streamUrl: url, matched };
}

/**
 * Read the JW Player source out of a loaded webview and play it locally.
 * @param {HTMLElement} webview the <webview> showing the provider player page
 * @param {{startTime?: number, timeoutMs?: number}} [options]
 */
export async function resolveWebviewStream(webview, { startTime = 0, timeoutMs = 20000 } = {}) {
  const file = await extractJwFile(webview, { timeoutMs });
  if (!file) return { ok: false, error: "Could not read the player config" };
  return startLocalPlayer({
    url: file,
    kind: /\.m3u8(\?|$)/i.test(file) ? "m3u8" : "mp4",
    headers: {},
    followRedirects: true,
    startTime,
    contentType: null,
    matched: null,
  });
}

// Reads the configured source from a JW Player instance. `preload: "none"`
// means no m3u8 request is ever made, so request interception cannot work.
const JW_EXTRACT_JS = `(() => {
  try {
    const jw = window.jwplayer;
    if (typeof jw !== "function") return null;
    const player = jw();
    if (!player) return null;
    const item = player.getPlaylistItem ? player.getPlaylistItem() : null;
    if (item && typeof item.file === "string") return item.file;
    const playlist = player.getPlaylist ? player.getPlaylist() : null;
    if (playlist && playlist[0] && playlist[0].file) return playlist[0].file;
    const config = player.getConfig ? player.getConfig() : null;
    if (config && config.sources && config.sources[0] && config.sources[0].file) {
      return config.sources[0].file;
    }
  } catch (e) {}
  return null;
})()`;

/**
 * Poll a webview for the JW Player source URL.
 * @returns {Promise<string|null>}
 */
export async function extractJwFile(webview, { timeoutMs = 20000, intervalMs = 500 } = {}) {
  if (!webview?.executeJavaScript) return null;
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      const file = await webview.executeJavaScript(JW_EXTRACT_JS);
      if (typeof file === "string" && /^https?:\/\//i.test(file)) return file;
    } catch {
      // guest not ready yet
    }
    await new Promise((resolve) => setTimeout(resolve, intervalMs));
  }
  return null;
}

export { JW_EXTRACT_JS };
