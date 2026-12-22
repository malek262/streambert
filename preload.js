const { contextBridge, ipcRenderer, webFrame } = require("electron");

contextBridge.exposeInMainWorld("electron", {
  // Cleaned Chromium UA (no Electron/app tokens)
  cleanUserAgent: ipcRenderer.sendSync("get-clean-user-agent"),

  // m3u8 capture
  onM3u8Found: (cb) => {
    const h = (_, url) => cb(url);
    ipcRenderer.on("m3u8-found", h);
    return h;
  },
  offM3u8Found: (h) => ipcRenderer.removeListener("m3u8-found", h),

  // subtitle capture (.vtt / .srt), cb receives { url, lang }
  onSubtitleFound: (cb) => {
    const h = (_, data) => cb(data);
    ipcRenderer.on("subtitle-found", h);
    return h;
  },
  offSubtitleFound: (h) => ipcRenderer.removeListener("subtitle-found", h),

  // Download progress events
  onDownloadProgress: (cb) => {
    const h = (_, d) => cb(d);
    ipcRenderer.on("download-progress", h);
    return h;
  },
  offDownloadProgress: (h) =>
    ipcRenderer.removeListener("download-progress", h),

  // Download actions
  startDownload: (args) => ipcRenderer.invoke("start-download", args),
  startSeasonDownload: (args) => ipcRenderer.invoke("start-season-download", args),
  startSeasonJob: (args) => ipcRenderer.invoke("start-season-job", args),
  scheduleSeasonJob: (args) => ipcRenderer.invoke("schedule-season-job", args),
  cancelSeasonJob: (args) => ipcRenderer.invoke("cancel-season-job", args),
  removeSeasonJob: (args) => ipcRenderer.invoke("remove-season-job", args),
  listSeasonJobs: () => ipcRenderer.invoke("list-season-jobs"),
  onSeasonJobsChanged: (cb) => {
    const h = () => cb();
    ipcRenderer.on("season-jobs-changed", h);
    return () => ipcRenderer.removeListener("season-jobs-changed", h);
  },
  onSeasonJobMissed: (cb) => {
    const h = (_, d) => cb(d);
    ipcRenderer.on("season-job-missed", h);
    return () => ipcRenderer.removeListener("season-job-missed", h);
  },
  cancelDownload: (args) => ipcRenderer.invoke("cancel-download", args),
  pauseDownload: (args) => ipcRenderer.invoke("pause-download", args),
  resumeDownload: (args) => ipcRenderer.invoke("resume-download", args),
  getDownloads: () => ipcRenderer.invoke("get-downloads"),
  deleteDownload: (args) => ipcRenderer.invoke("delete-download", args),
  showInFolder: (path) => ipcRenderer.invoke("show-in-folder", path),
  fileExists: (path) => ipcRenderer.invoke("file-exists", path),
  scanDirectory: (path) => ipcRenderer.invoke("scan-directory", path),

  // Misc
  pickFolder: () => ipcRenderer.invoke("pick-folder"),
  openExternal: (url) => ipcRenderer.invoke("open-external", url),
  openPath: (filePath) => ipcRenderer.invoke("open-path", filePath),
  getInstallPath: () => ipcRenderer.invoke("get-install-path"),
  openPathAtTime: (filePath, seconds, subtitlePaths) =>
    ipcRenderer.invoke("open-path-at-time", {
      filePath,
      seconds,
      subtitlePaths,
    }),
  openStreamExternal: (args) => ipcRenderer.invoke("open-stream-external", args),
  pruneSubtitlePaths: (downloadId) =>
    ipcRenderer.invoke("prune-subtitle-paths", { downloadId }),

  // Close confirmation
  onConfirmClose: (cb) => {
    const h = (_, data) => cb(data);
    ipcRenderer.on("confirm-close", h);
    return h;
  },
  offConfirmClose: (h) => ipcRenderer.removeListener("confirm-close", h),
  respondClose: (confirm) => ipcRenderer.send("close-response", confirm),

  // anime episode resolver (main-process HTTP, bypasses CORS/bot-check)
  resolveHiAnime: (args) => ipcRenderer.invoke("resolve-hianime", args),
  setPlayerVideo: (args) => ipcRenderer.invoke("set-player-video", args),
  // progress of the HiAnime lookup (stage: "search" | "episodes" | "stream");
  // returns an unsubscribe function
  onHiAnimeProgress: (cb) => {
    const h = (_, data) => cb(data?.stage);
    ipcRenderer.on("hianime-progress", h);
    return () => ipcRenderer.removeListener("hianime-progress", h);
  },
  debugHiAnime: (args) => ipcRenderer.invoke("debug-hianime", args),

  // title-resolved (Arabic / general) providers
  resolveArabicSource: (args) => ipcRenderer.invoke("resolve-arabic-source", args),
  listArabicEpisodes: (args) =>
    ipcRenderer.invoke("list-arabic-episodes", args),
  // the servers a provider's own watch page offers, and one of them resolved
  listArabicServers: (args) => ipcRenderer.invoke("list-arabic-servers", args),
  verifyFaselMedia: (args) => ipcRenderer.invoke("verify-fasel-media", args),
  resolveArabicServer: (args) =>
    ipcRenderer.invoke("resolve-arabic-server", args),
  // the provider directory (seeds / domains), and a forced refresh of it
  getArabicProviders: () => ipcRenderer.invoke("get-arabic-providers"),
  refreshArabicProviders: (args) => ipcRenderer.invoke("refresh-arabic-providers", args),
  setArabicPlayerVideo: (args) =>
    ipcRenderer.invoke("set-arabic-player-video", args),
  // Drop a local player page that will never be shown (the title changed
  // while its stream was being prepared).
  closeArabicPlayer: (token) =>
    ipcRenderer.invoke("close-arabic-player", token),
  // host-level probe of an embed provider's origin (DNS / TLS / 5xx only)
  checkSourceHealth: (url) => ipcRenderer.invoke("check-source-health", { url }),
  // native EmbedWave resolver (provider catalog, ranked files, verified stream)
  resolveEmbedwaveSource: (args) =>
    ipcRenderer.invoke("resolve-embedwave-source", args),
  // one provider answered: { type: "providers" | "provider", providers | provider }
  onEmbedwaveProgress: (cb) => {
    const h = (_, data) => cb(data);
    ipcRenderer.on("embedwave-progress", h);
    return () => ipcRenderer.removeListener("embedwave-progress", h);
  },
  // Live TV has a fixed metadata API and loads only published embeds.
  listIptvSources: () => ipcRenderer.invoke("iptv-sources"),
  listIptvChannels: (source) => ipcRenderer.invoke("iptv-channels", source),
  getIptvLanguages: (source) => ipcRenderer.invoke("iptv-languages", source),
  // The viewer's own M3U playlists: the guide, its filters and the favourites
  // list work on them exactly as they do on the public guide.
  listIptvCustomPlaylists: () => ipcRenderer.invoke("iptv-custom-list"),
  listIptvCustomChannels: (id) => ipcRenderer.invoke("iptv-custom-channels", id),
  addIptvCustomPlaylist: (args) => ipcRenderer.invoke("iptv-custom-add", args),
  removeIptvCustomPlaylist: (id) => ipcRenderer.invoke("iptv-custom-remove", id),
  refreshIptvCustomPlaylist: (id) => ipcRenderer.invoke("iptv-custom-refresh", id),
  getIptvCustomLanguages: (id) => ipcRenderer.invoke("iptv-custom-languages", id),
  pickIptvCustomFile: () => ipcRenderer.invoke("iptv-custom-pick-file"),
  playIptvCustomChannel: (args) => ipcRenderer.invoke("iptv-custom-play", args),
  // lookup stages: "search" | "match" | "episodes" | "stream"
  onArabicProgress: (cb) => {
    const h = (_, data) => cb(data?.stage, data?.sourceId);
    ipcRenderer.on("arabic-progress", h);
    return () => ipcRenderer.removeListener("arabic-progress", h);
  },
  // the origin rejected the media request (expired / IP-bound token)
  onArabicStreamExpired: (cb) => {
    const h = (_, data) => cb(data);
    ipcRenderer.on("arabic-stream-expired", h);
    return () => ipcRenderer.removeListener("arabic-stream-expired", h);
  },

  // MDBList (lists, ratings, catalog). Runs in the main process so responses
  // are cached on disk and the daily request budget is respected.
  mdblistCall: (op, args, apiKey) =>
    ipcRenderer.invoke("mdblist-call", { op, args, apiKey }),
  mdblistQuota: () => ipcRenderer.invoke("mdblist-quota"),
  mdblistClearCache: () => ipcRenderer.invoke("mdblist-clear-cache"),

  // IMDb (main-process GraphQL client)
  imdbCall: (op, args) => ipcRenderer.invoke("imdb-call", { op, args }),
  imdbClearCache: () => ipcRenderer.invoke("imdb-clear-cache"),

  // App version (from package.json via Electron)
  getAppVersion: () => ipcRenderer.invoke("get-app-version"),

  // Webview fullscreen
  onWebviewEnterFullscreen: (cb) => {
    const h = () => cb();
    ipcRenderer.on("webview-enter-fullscreen", h);
    return h;
  },
  offWebviewEnterFullscreen: (h) =>
    ipcRenderer.removeListener("webview-enter-fullscreen", h),
  onWebviewLeaveFullscreen: (cb) => {
    const h = () => cb();
    ipcRenderer.on("webview-leave-fullscreen", h);
    return h;
  },
  offWebviewLeaveFullscreen: (h) =>
    ipcRenderer.removeListener("webview-leave-fullscreen", h),
  // The guest asks the app to enter / leave fullscreen (fullscreen bridge)
  onWebviewFullscreenRequest: (cb) => {
    const h = (_, data) => cb(data);
    ipcRenderer.on("webview-fullscreen-request", h);
    return h;
  },
  offWebviewFullscreenRequest: (h) =>
    ipcRenderer.removeListener("webview-fullscreen-request", h),
  // Tell the guest's frames what the host's fullscreen state is
  syncGuestFullscreen: (args) =>
    ipcRenderer.invoke("sync-guest-fullscreen", args),
  // The window itself, when the host page cannot fullscreen its own element
  setWindowFullscreen: (on) => ipcRenderer.invoke("set-window-fullscreen", { on }),
  onWindowFullscreenChanged: (cb) => {
    const h = (_, data) => cb(data);
    ipcRenderer.on("window-fullscreen-changed", h);
    return h;
  },
  offWindowFullscreenChanged: (h) =>
    ipcRenderer.removeListener("window-fullscreen-changed", h),

  // Block stats
  onBlockedUpdate: (cb) => {
    const h = (_, data) => cb(data);
    ipcRenderer.on("blocked-stats-update", h);
    return h;
  },
  offBlockedUpdate: (h) =>
    ipcRenderer.removeListener("blocked-stats-update", h),
  getBlockStats: () => ipcRenderer.invoke("get-block-stats"),

  // Desktop notifications (triggered from renderer, executed in main)
  showNotification: ({ title, body, silent }) =>
    ipcRenderer.invoke("show-notification", { title, body, silent }),

  // Quit app
  quitApp: () => ipcRenderer.invoke("quit-app"),

  // Signal to main process that the player has stopped
  playerStopped: () => ipcRenderer.send("player-stopped"),

  // Storage cleaning
  getCacheSize: () => ipcRenderer.invoke("get-cache-size"),
  getDownloadsSize: () => ipcRenderer.invoke("get-downloads-size"),
  clearAppCache: () => ipcRenderer.invoke("clear-app-cache"),
  queryVideoProgress: (webContentsId) =>
    ipcRenderer.invoke("query-video-progress", webContentsId),
  // Seek the embed player's <video> (nested frames included)
  seekVideoProgress: (args) => ipcRenderer.invoke("seek-video-progress", args),
  // Playback clock of the provider's <video>, for the app's subtitle layer
  readVideoTime: (webContentsId) =>
    ipcRenderer.invoke("read-video-time", webContentsId),
  // Switch the provider's own captions off / on (every frame of the player)
  setProviderCaptions: (args) =>
    ipcRenderer.invoke("set-provider-captions", args),
  // The subtitle tracks the provider's own player ships for this file
  listProviderCaptions: (args) =>
    ipcRenderer.invoke("list-provider-captions", args),
  selectProviderCaption: (args) =>
    ipcRenderer.invoke("select-provider-caption", args),
  // User-data mirror (survives a full or wiped localStorage)
  loadUserState: () => ipcRenderer.invoke("load-user-state"),
  saveUserState: (data) => ipcRenderer.invoke("save-user-state", data),
  clearUserState: () => ipcRenderer.invoke("clear-user-state"),
  // Local diagnostics log (never leaves the machine)
  writeLog: (entries) => ipcRenderer.invoke("write-log", entries),
  readLog: (limit) => ipcRenderer.invoke("read-log", limit),
  clearLog: () => ipcRenderer.invoke("clear-log"),
  clearWatchData: () => ipcRenderer.invoke("clear-watch-data"),
  deleteAllDownloads: () => ipcRenderer.invoke("delete-all-downloads"),
  resetApp: () => ipcRenderer.invoke("reset-app"),
  // Subtitles
  searchSubtitles: (args) => ipcRenderer.invoke("search-subtitles", args),
  getSubtitleUrl: (args) => ipcRenderer.invoke("get-subtitle-url", args),
  fetchSubtitleText: (args) => ipcRenderer.invoke("fetch-subtitle-text", args),
  downloadSubtitlesForFile: (args) =>
    ipcRenderer.invoke("download-subtitles-for-file", args),
  deleteSubtitleFile: (args) =>
    ipcRenderer.invoke("delete-subtitle-file", args),
  // Wyzie API key redemption
  wyzieOpenRedeem: () => ipcRenderer.invoke("wyzie-open-redeem"),
  wyzieValidateKey: (key) => ipcRenderer.invoke("wyzie-validate-key", key),
  // Secure key store (OS-encrypted via safeStorage)
  secureGet: (key) =>
    ipcRenderer.invoke("secure-store-get", key).then((r) => r.value ?? null),
  secureSet: (key, value) =>
    ipcRenderer.invoke("secure-store-set", { key, value }),
  // Picture-in-Picture pop-out (full player UI, only one stream active at a time)
  openPipWindow: (url, title, userAgent = null) =>
    ipcRenderer.invoke("open-pip-window", { url, title, userAgent }),
  closePipWindow: () => ipcRenderer.invoke("close-pip-window"),
  getPipWebContentsId: () => ipcRenderer.invoke("get-pip-webcontents-id"),
  onPipOpened: (cb) => {
    const h = () => cb();
    ipcRenderer.on("pip-window-opened", h);
    return h;
  },
  offPipOpened: (h) => ipcRenderer.removeListener("pip-window-opened", h),
  onPipClosed: (cb) => {
    const h = () => cb();
    ipcRenderer.on("pip-window-closed", h);
    return h;
  },
  offPipClosed: (h) => ipcRenderer.removeListener("pip-window-closed", h),
  // Window controls (Windows custom titlebar)
  windowMinimize: () => ipcRenderer.invoke("window-minimize"),
  windowToggleMaximize: () => ipcRenderer.invoke("window-toggle-maximize"),
  windowClose: () => ipcRenderer.invoke("window-close"),
  windowIsMaximized: () => ipcRenderer.invoke("window-is-maximized"),
  getPlatform: () => ipcRenderer.invoke("get-platform"),
  // Push events: main process emits "window-maximized" with a boolean payload
  onWindowMaximize: (cb) => {
    const h = (_, v) => cb(v);
    ipcRenderer.on("window-maximized", h);
    return h;
  },
  offWindowMaximize: (h) => ipcRenderer.removeListener("window-maximized", h),
  getVideoDuration: (filePath) =>
    ipcRenderer.invoke("get-video-duration", filePath),
  setZoomFactor: (factor) => webFrame.setZoomFactor(factor),
  // Auto-updater
  detectUpdateFormat: () => ipcRenderer.invoke("detect-update-format"),
  downloadAndInstallUpdate: (args) =>
    ipcRenderer.invoke("download-and-install-update", args),
  cancelUpdate: () => ipcRenderer.invoke("cancel-update"),
  onUpdateProgress: (cb) => {
    const h = (_, data) => cb(data);
    ipcRenderer.on("update-progress", h);
    return h;
  },
  offUpdateProgress: (h) => ipcRenderer.removeListener("update-progress", h),
  // Scheduled backups
  getScheduledBackupSettings: () =>
    ipcRenderer.invoke("get-scheduled-backup-settings"),
  setScheduledBackupSettings: (settings) =>
    ipcRenderer.invoke("set-scheduled-backup-settings", settings),
  performScheduledBackup: (args) =>
    ipcRenderer.invoke("perform-scheduled-backup", args),
  onScheduledBackupRequested: (cb) => {
    const h = () => cb();
    ipcRenderer.on("scheduled-backup-requested", h);
    return h;
  },
  offScheduledBackupRequested: (h) =>
    ipcRenderer.removeListener("scheduled-backup-requested", h),

  fetchReleaseImage: (url) =>
    ipcRenderer.invoke("fetch-release-image", { url }),

  // Discord Rich Presence (off by default, toggled in Settings)
  discordRpcSetEnabled: (enabled) =>
    ipcRenderer.invoke("discord-rpc-set-enabled", enabled),
  discordRpcUpdateActivity: (activity) =>
    ipcRenderer.invoke("discord-rpc-update-activity", activity),
});

if (process.platform === "darwin") {
  navigator.mediaDevices?.addEventListener("devicechange", () => {
    ipcRenderer.send("audio-device-changed");
  });
}
