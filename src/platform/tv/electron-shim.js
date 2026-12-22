// window.electron for the Android TV host.
//
// Same member names and shapes as preload.js, so the renderer code is
// untouched. Three kinds of implementation:
//   - in-renderer main process (src/ipc modules registered by tv/main-process.js)
//   - native bridge (HTTP, files, secure storage, loopback player server)
//   - guest frames (video progress, seek, provider captions)

import { bridge, callNative, callNativeSafe } from "./bridge.js";
import * as guest from "./guest.js";

let mainProcess = null;

export function setMainProcess(instance) {
  mainProcess = instance;
}

const boot = () => bridge.boot() || {};

const unsupported = (what) => async () => ({ ok: false, error: `unsupported on Android TV: ${what}` });

const invoke = (channel) => (args) => {
  if (!mainProcess) return Promise.reject(new Error("main process not ready"));
  return mainProcess.invoke(channel, args);
};

const listenerHandles = new Map();
function onLocal(channel, adapt) {
  return (callback) => {
    const fn = adapt ? (payload) => callback(adapt(payload)) : callback;
    const off = bridge.onLocal(channel, fn);
    const handle = { off };
    listenerHandles.set(handle, off);
    return handle;
  };
}
function offLocal(handle) {
  const off = listenerHandles.get(handle);
  if (off) {
    off();
    listenerHandles.delete(handle);
  }
}

const never = () => () => {};
const noop = () => {};

export function createElectronBridge() {
  const api = {
    // ── Identity ────────────────────────────────────────────────────────────
    cleanUserAgent: boot().userAgent || "",
    getAppVersion: async () => boot().appVersion || "0.0.0",
    getPlatform: async () => "android",

    // ── Stream / subtitle capture (download flow, off on TV) ────────────────
    onM3u8Found: never(),
    offM3u8Found: noop,
    onSubtitleFound: never(),
    offSubtitleFound: noop,

    // ── Downloads: the feature does not exist on TV ─────────────────────────
    startDownload: unsupported("downloads"),
    startSeasonDownload: unsupported("downloads"),
    startSeasonJob: unsupported("downloads"),
    scheduleSeasonJob: unsupported("downloads"),
    cancelSeasonJob: unsupported("downloads"),
    removeSeasonJob: unsupported("downloads"),
    listSeasonJobs: async () => [],
    onSeasonJobsChanged: never(),
    onSeasonJobMissed: never(),
    cancelDownload: unsupported("downloads"),
    pauseDownload: unsupported("downloads"),
    resumeDownload: unsupported("downloads"),
    getDownloads: async () => [],
    deleteDownload: unsupported("downloads"),
    deleteAllDownloads: async () => ({ ok: true }),

    // ── Desktop files ───────────────────────────────────────────────────────
    showInFolder: unsupported("file reveal"),
    fileExists: async () => false,
    scanDirectory: unsupported("directory scan"),
    pickFolder: unsupported("folder picker"),
    openPath: unsupported("external player"),
    getInstallPath: async () => null,
    openPathAtTime: unsupported("external player"),
    openStreamExternal: unsupported("external player"),
    pruneSubtitlePaths: async () => ({ ok: true }),

    // ── Misc ────────────────────────────────────────────────────────────────
    openExternal: (url) => callNativeSafe("intent.open", { url: String(url) }),
    onConfirmClose: never(),
    offConfirmClose: noop,
    respondClose: noop,

    // ── HiAnime / Arabic / EmbedWave ────────────────────────────────────────
    resolveHiAnime: invoke("resolve-hianime"),
    setPlayerVideo: invoke("set-player-video"),
    onHiAnimeProgress: onLocal("hianime-progress", (data) => data?.stage),
    debugHiAnime: invoke("debug-hianime"),
    resolveArabicSource: invoke("resolve-arabic-source"),
    listArabicEpisodes: invoke("list-arabic-episodes"),
    listArabicServers: invoke("list-arabic-servers"),
    verifyFaselMedia: invoke("verify-fasel-media"),
    resolveArabicServer: invoke("resolve-arabic-server"),
    getArabicProviders: invoke("get-arabic-providers"),
    refreshArabicProviders: invoke("refresh-arabic-providers"),
    setArabicPlayerVideo: invoke("set-arabic-player-video"),
    closeArabicPlayer: invoke("close-arabic-player"),
    checkSourceHealth: invoke("check-source-health"),
    resolveEmbedwaveSource: invoke("resolve-embedwave-source"),
    onEmbedwaveProgress: onLocal("embedwave-progress"),
    onArabicProgress: onLocal("arabic-progress", (data) => [data?.stage, data?.sourceId]),
    onArabicStreamExpired: onLocal("arabic-stream-expired"),

    // ── IPTV ────────────────────────────────────────────────────────────────
    listIptvSources: () => invoke("iptv-sources")(),
    listIptvChannels: (source) => invoke("iptv-channels")(source),
    getIptvLanguages: (source) => invoke("iptv-languages")(source),
    listIptvCustomPlaylists: () => invoke("iptv-custom-list")(),
    listIptvCustomChannels: (id) => invoke("iptv-custom-channels")(id),
    addIptvCustomPlaylist: (args) => invoke("iptv-custom-add")(args),
    removeIptvCustomPlaylist: (id) => invoke("iptv-custom-remove")(id),
    refreshIptvCustomPlaylist: (id) => invoke("iptv-custom-refresh")(id),
    getIptvCustomLanguages: (id) => invoke("iptv-custom-languages")(id),
    pickIptvCustomFile: () => invoke("iptv-custom-pick-file")(),
    playIptvCustomChannel: (args) => invoke("iptv-custom-play")(args),

    // ── MDBList / IMDb ──────────────────────────────────────────────────────
    mdblistCall: (op, args, apiKey) => invoke("mdblist-call")({ op, args, apiKey }),
    mdblistQuota: () => invoke("mdblist-quota")(),
    mdblistClearCache: () => invoke("mdblist-clear-cache")(),
    imdbCall: (op, args) => invoke("imdb-call")({ op, args }),
    imdbClearCache: () => invoke("imdb-clear-cache")(),

    // ── Fullscreen: the app already owns the whole screen on a TV ───────────
    onWebviewEnterFullscreen: never(),
    offWebviewEnterFullscreen: noop,
    onWebviewLeaveFullscreen: never(),
    offWebviewLeaveFullscreen: noop,
    onWebviewFullscreenRequest: never(),
    offWebviewFullscreenRequest: noop,
    syncGuestFullscreen: async () => ({ ok: true }),
    setWindowFullscreen: async () => ({ ok: true, fullscreen: true }),
    onWindowFullscreenChanged: never(),
    offWindowFullscreenChanged: noop,

    // ── Diagnostics ─────────────────────────────────────────────────────────
    onBlockedUpdate: (callback) => bridge.on("guard.stats", callback),
    offBlockedUpdate: noop,
    getBlockStats: () => callNativeSafe("guard.stats", {}),
    showNotification: (payload) => callNativeSafe("notify.show", payload || {}),
    quitApp: () => callNativeSafe("app.exit", {}),
    playerStopped: () => callNativeSafe("media.stopped", {}),

    // ── Storage ─────────────────────────────────────────────────────────────
    getCacheSize: () => callNativeSafe("storage.size", { kind: "cache" }),
    getDownloadsSize: async () => 0,
    clearAppCache: () => callNativeSafe("storage.clearCache", {}),
    queryVideoProgress: (id) => guest.queryProgress(id),
    seekVideoProgress: ({ webContentsId, seconds, relative } = {}) =>
      guest.seek(webContentsId, { seconds, relative }),
    readVideoTime: (id) => guest.readTime(id),
    setProviderCaptions: ({ webContentsId, enabled } = {}) => guest.setCaptions(webContentsId, enabled),
    listProviderCaptions: ({ webContentsId } = {}) => guest.listCaptions(webContentsId),
    selectProviderCaption: ({ webContentsId, key } = {}) => guest.selectCaption(webContentsId, key),
    loadUserState: () => callNative("state.load", {}).then((result) => result?.data ?? null),
    saveUserState: (data) => callNative("state.save", { data }),
    clearUserState: () => callNative("state.clear", {}),
    writeLog: (entries) => callNativeSafe("log.write", { entries }),
    readLog: (limit) => callNativeSafe("log.read", { limit }),
    clearLog: () => callNativeSafe("log.clear", {}),
    clearWatchData: async () => ({ ok: true }),
    resetApp: () => callNativeSafe("app.reset", {}),

    // ── Subtitles ───────────────────────────────────────────────────────────
    searchSubtitles: invoke("search-subtitles"),
    getSubtitleUrl: invoke("get-subtitle-url"),
    fetchSubtitleText: invoke("fetch-subtitle-text"),
    downloadSubtitlesForFile: unsupported("sidecar subtitles"),
    deleteSubtitleFile: async () => ({ ok: true }),
    wyzieOpenRedeem: unsupported("browser redeem"),
    wyzieValidateKey: async () => ({ ok: false, error: "unsupported" }),

    // ── Secure key store (Android Keystore) ─────────────────────────────────
    secureGet: (key) => callNative("secure.get", { key }).then((result) => result?.value ?? null),
    secureSet: (key, value) => callNative("secure.set", { key, value: value ?? "" }),

    // ── Picture-in-picture: not a TV category for media playback ────────────
    openPipWindow: unsupported("picture-in-picture"),
    closePipWindow: async () => ({ ok: true }),
    getPipWebContentsId: async () => null,
    onPipOpened: never(),
    offPipOpened: noop,
    onPipClosed: never(),
    offPipClosed: noop,

    // ── Window chrome ───────────────────────────────────────────────────────
    windowMinimize: async () => ({ ok: false }),
    windowToggleMaximize: async () => ({ ok: false }),
    windowClose: async () => ({ ok: false }),
    windowIsMaximized: async () => false,
    onWindowMaximize: never(),
    offWindowMaximize: noop,
    getVideoDuration: async () => null,
    setZoomFactor: (factor) => callNativeSafe("display.zoom", { factor: Number(factor) || 1 }),

    // ── Updates ─────────────────────────────────────────────────────────────
    detectUpdateFormat: async () => ({ ok: false, error: "unsupported" }),
    downloadAndInstallUpdate: unsupported("updates"),
    cancelUpdate: async () => ({ ok: true }),
    onUpdateProgress: never(),
    offUpdateProgress: noop,

    // ── Scheduled backup ────────────────────────────────────────────────────
    getScheduledBackupSettings: async () => ({ enabled: false }),
    setScheduledBackupSettings: async () => ({ ok: true }),
    performScheduledBackup: unsupported("scheduled backup"),
    onScheduledBackupRequested: never(),
    offScheduledBackupRequested: noop,
    fetchReleaseImage: async () => null,

    // ── Discord Rich Presence ───────────────────────────────────────────────
    discordRpcSetEnabled: async () => ({ ok: false }),
    discordRpcUpdateActivity: async () => ({ ok: false }),
  };

  // Members whose preload contract returns an unsubscribe function.
  api.onSeasonJobsChanged = () => () => {};
  api.onSeasonJobMissed = () => () => {};
  api.onHiAnimeProgress = (callback) => bridge.onLocal("hianime-progress", (data) => callback(data?.stage));
  api.onEmbedwaveProgress = (callback) => bridge.onLocal("embedwave-progress", callback);
  api.onArabicProgress = (callback) =>
    bridge.onLocal("arabic-progress", (data) => callback(data?.stage, data?.sourceId));
  api.onArabicStreamExpired = (callback) => bridge.onLocal("arabic-stream-expired", callback);
  api.onScheduledBackupRequested = () => () => {};
  api.onUpdateProgress = () => () => {};
  api.onPipOpened = () => () => {};
  api.onPipClosed = () => () => {};
  api.onWindowMaximize = () => () => {};
  api.onWebviewEnterFullscreen = () => () => {};
  api.onWebviewLeaveFullscreen = () => () => {};
  api.onWebviewFullscreenRequest = () => () => {};
  api.onWindowFullscreenChanged = () => () => {};
  api.onConfirmClose = () => () => {};
  api.onM3u8Found = () => () => {};
  api.onSubtitleFound = () => () => {};
  api.onBlockedUpdate = (callback) => bridge.on("guard.stats", callback);
  api.offBlockedUpdate = noop;
  api.offSeasonJobsChanged = noop;

  return api;
}

export function installElectronBridge() {
  if (typeof window === "undefined") return;
  window.electron = createElectronBridge();
}
