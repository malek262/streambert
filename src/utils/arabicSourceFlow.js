// ── Renderer-side flow for the title-resolved (Arabic / general) sources ──────
// Keeps the pages thin: resolve in the main process, then either hand the
// stream to the local player server or report that the user has to pick a
// title. FaselHD is special: its m3u8 only exists inside a JW Player config the
// player page builds at runtime, so the page is loaded in the webview first and
// the config is read back from it.
//
// EmbedWave is resolved natively (src/ipc/embedwave.js): the main process owns
// the provider catalog, ranks the files and verifies the stream, so the page
// only starts the local player with what it was given.
import { PLAYER_SOURCES } from "./playerSources.mjs";
import { playerPageOptions } from "./playerPageOptions.mjs";
import { fetchArabicTitles } from "./api";
import { EXPIRED, waitForPlayerFile } from "./playbackRecovery.mjs";

/** Forget a local player page that is no longer going to be shown. */
async function discardLocalPlayer(playerUrl) {
  try {
    const token = new URL(playerUrl).searchParams.get("t");
    if (token) await window.electron?.closeArabicPlayer?.(token);
  } catch {
    // a missing bridge or a malformed URL only leaks memory
  }
}

const abandoned = () => ({ ok: false, abandoned: true, error: "Abandoned" });

/**
 * The servers of a resolve result as the player shows them.
 * Older results carried plain URLs; every entry is normalised to
 * `{ id, label, url }` so the picker and the recovery flow agree on the shape.
 */
export function normalizeServers(res) {
  const out = [];
  (Array.isArray(res?.servers) ? res.servers : []).forEach((entry, index) => {
    if (typeof entry === "string") {
      if (entry) out.push({ id: String(index), label: `Server ${index + 1}`, url: entry });
      return;
    }
    if (entry?.id != null || entry?.url) {
      out.push({
        id: String(entry.id ?? index),
        label: entry.label || `Server ${index + 1}`,
        url: entry.url,
      });
    }
  });
  if (!out.length && res?.kind === "webview" && res.url) out.push({ id: "0", label: "Server 1", url: res.url });
  return out;
}

/** The server list plus which one is playing, as the picker needs it. */
function serverInfo(res, sourceId) {
  const servers = normalizeServers(res);
  const current = servers.find((server) => server.id === String(res?.serverId ?? "")) ?? null;
  return {
    servers,
    serverId: current?.id ?? (servers.length ? servers[0].id : null),
    serverLabel: res?.serverLabel || current?.label || null,
    pageUrl: res?.pageUrl || res?.matched?.url || null,
    sourceId: sourceId ?? res?.source ?? null,
  };
}

/**
 * Resolve a stream and start the local player for it.
 * @param {object} args  resolve-arabic-source payload
 * @param {{startTime?: number}} [options]
 * @returns {Promise<{ok: boolean, kind?: string, playerUrl?: string, streamUrl?: string,
 *   url?: string, pageUrl?: string|null, matched?: object|null,
 *   needsPicker?: boolean, candidates?: Array, error?: string}>}
 */
export async function resolveArabicFlow(args, { startTime = 0, isCurrent = null } = {}) {
  const api = window.electron;
  if (!api?.resolveArabicSource) {
    return { ok: false, error: "Resolver unavailable" };
  }

  // The site's own name for the title (TMDB alternative titles) is what these
  // providers index; it is fetched here so the key never leaves the renderer
  // and a slow metadata call can only cost a short, bounded wait.
  const { tmdbId, apiKey, altTitles, ...payload } = args || {};
  const names = Array.isArray(altTitles)
    ? altTitles
    : tmdbId != null && apiKey
      ? await fetchArabicTitles(payload.type, tmdbId, apiKey)
      : [];

  const res = await api.resolveArabicSource({ ...payload, altTitles: names });
  if (!res) return { ok: false, error: "No response from resolver" };
  // The viewer moved on while the resolver was working: nothing to start.
  if (isCurrent && !isCurrent()) return abandoned();
  if (res.needsPicker) {
    return { ok: false, needsPicker: true, candidates: res.candidates || [] };
  }
  if (!res.ok) return { ok: false, error: res.error || "No stream found" };

  if (res.kind === "webview") {
    return {
      ok: true,
      kind: "webview",
      url: res.url,
      ...serverInfo(res, args?.sourceId),
      matched: res.matched || null,
    };
  }

  const started = await startLocalPlayer({
    url: res.url,
    kind: res.kind,
    headers: res.headers || {},
    followRedirects: res.followRedirects !== false,
    startTime,
    qualities: res.qualities || null,
    subtitles: res.subtitles || null,
    contentType: res.contentType || null,
    matched: res.matched || null,
    isCurrent,
  });
  if (!started.ok) return started;
  return { ...started, ...serverInfo(res, args?.sourceId) };
}

/**
 * One server of a watch page → the local player for it.
 * The page is re-read in the main process, so a server whose link expired is
 * resolved again instead of replaying a dead URL.
 *
 * @param {{sourceId: string, url: string, serverId?: string, serverUrl?: string}} args
 * @param {{startTime?: number, isCurrent?: () => boolean}} [options]
 */
export async function resolveArabicServerFlow(args, { startTime = 0, isCurrent = null } = {}) {
  const api = window.electron;
  if (!api?.resolveArabicServer) return { ok: false, error: "Resolver unavailable" };

  const res = await api.resolveArabicServer(args);
  if (!res) return { ok: false, error: "No response from resolver" };
  if (isCurrent && !isCurrent()) return abandoned();
  if (!res.ok) {
    return {
      ok: false,
      error: res.error || "This server has no playable stream",
      ...serverInfo(res, args?.sourceId),
    };
  }

  if (res.kind === "webview") {
    return {
      ok: true,
      kind: "webview",
      url: res.url,
      ...serverInfo(res, args?.sourceId),
      matched: res.matched || null,
    };
  }

  const started = await startLocalPlayer({
    url: res.url,
    kind: res.kind,
    headers: res.headers || {},
    followRedirects: res.followRedirects !== false,
    startTime,
    qualities: res.qualities || null,
    subtitles: res.subtitles || null,
    contentType: res.contentType || null,
    matched: res.matched || null,
    isCurrent,
  });
  return { ...started, ...serverInfo(res, args?.sourceId) };
}

/**
 * Resolve a stream for any title-resolved source and start the local player.
 * The source's own `resolver` decides which main-process resolver is used, so
 * the pages never have to branch on it.
 * @param {object} args  resolver payload; `sourceId` picks the resolver
 * @param {{startTime?: number}} [options]
 */
export async function resolveSourceFlow(args, options = {}) {
  const source = PLAYER_SOURCES.find((entry) => entry.id === args?.sourceId);
  if (source?.resolver === "embedwave") return resolveEmbedwaveFlow(args, options);
  return resolveArabicFlow(args, options);
}

/**
 * Resolve a stream with the native EmbedWave resolver.
 * @param {object} args  resolve-embedwave-source payload
 * @param {{startTime?: number}} [options]
 */
export async function resolveEmbedwaveFlow(args, { startTime = 0, isCurrent = null } = {}) {
  const api = window.electron;
  if (!api?.resolveEmbedwaveSource) {
    return { ok: false, error: "Resolver unavailable" };
  }
  const res = await api.resolveEmbedwaveSource(args);
  if (!res) return { ok: false, error: "No response from resolver" };
  if (isCurrent && !isCurrent()) return abandoned();
  if (!res.ok) {
    return {
      ok: false,
      error: res.error || "No stream found",
      providers: res.providers || [],
    };
  }

  const source = res.source;
  const started = await startLocalPlayer({
    url: source.url,
    kind: source.type === "m3u8" ? "m3u8" : "mp4",
    headers: source.headers || {},
    followRedirects: true,
    startTime,
    qualities: res.qualities || null,
    // The provider's own subtitle list for this episode.
    subtitles: res.subtitles || null,
    contentType: null,
    matched: res.matched || null,
    isCurrent,
  });
  if (!started.ok) return { ...started, providers: res.providers || [] };
  return {
    ...started,
    providers: res.providers || [],
    provider: res.provider,
    providerName: res.providerName || res.provider,
    source,
  };
}

async function startLocalPlayer({
  url,
  kind,
  headers,
  followRedirects,
  startTime,
  qualities,
  subtitles = null,
  contentType,
  matched,
  isCurrent = null,
}) {
  const player = await window.electron.setArabicPlayerVideo({
    url,
    kind,
    headers,
    followRedirects,
    startTime,
    qualities,
    subtitles,
    contentType,
    ...playerPageOptions(),
  });
  if (!player?.playerUrl) {
    return { ok: false, error: player?.error || "Failed to start local player" };
  }
  // The title changed while the page was being prepared: it will never be
  // shown, so it must not keep a stream request (and a player page) alive.
  if (isCurrent && !isCurrent()) {
    await discardLocalPlayer(player.playerUrl);
    return abandoned();
  }
  return {
    ok: true,
    kind,
    playerUrl: player.playerUrl,
    streamUrl: url,
    // The downloader has to replay these: hosts reject a bare request.
    headers: headers || {},
    followRedirects: followRedirects !== false,
    matched,
    qualities,
  };
}

/**
 * Read the JW Player source out of a loaded webview and play it locally.
 * @param {HTMLElement} webview the <webview> showing the provider player page
 * @param {{startTime?: number, timeoutMs?: number, signal?: AbortSignal}} [options]
 */
export async function resolveWebviewStream(webview, { startTime = 0, timeoutMs, signal, pageUrl } = {}) {
  const file = await extractJwFile(webview, { timeoutMs, signal });
  if (signal?.aborted) return abandoned();
  if (file === EXPIRED) return { ok: false, error: "token-expired" };
  if (!file) return { ok: false, error: "no-config" };
  if (pageUrl && !await window.electron.verifyFaselMedia({ url: file, pageUrl })) {
    return { ok: false, error: "unavailable" };
  }
  if (signal?.aborted) return abandoned();
  return startLocalPlayer({
    url: file,
    kind: /\.m3u8(\?|$)/i.test(file) ? "m3u8" : "mp4",
    headers: {},
    followRedirects: true,
    startTime,
    contentType: null,
    matched: null,
    isCurrent: () => !signal?.aborted,
  });
}

// Reads the configured source from a JW Player instance. `preload: "none"`
// means no m3u8 request is ever made, so request interception cannot work.
const JW_EXTRACT_JS = `(() => {
  try {
    // The provider draws its own notice in black on a black player, so it is
    // read here instead of being left for the viewer to find.
    const text = (document.body && document.body.innerText) || "";
    if (/token\\s*expired|انتهت\\s*الصلاحية|صلاحية\\s*التوكن/i.test(text)) return "__expired__";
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
export async function extractJwFile(webview, options = {}) {
  if (!webview?.executeJavaScript) return null;
  return waitForPlayerFile(() => webview.executeJavaScript(JW_EXTRACT_JS), options);
}

export { EXPIRED, JW_EXTRACT_JS };
