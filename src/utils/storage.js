// localStorage-based persistence (works in both Vite dev and prod)
import { logger } from "./logger";
//
// Every write is checked. A failed write used to disappear into an empty
// `catch {}`, so a full 5 MB quota silently dropped history, progress and
// settings. Now a quota error evicts the rebuildable caches and retries once,
// and anything that still fails is reported to the UI through the
// `streambert:storage-error` event.

const PREFIX = "streambert_";

// Rebuildable caches, in eviction order: the first entries are the cheapest to
// lose, the last ones are the most expensive to rebuild.
export const CACHE_KEYS = [
  "aniskipCache",
  "episodeGroupCache",
  "anilistCache",
  "mediaMetaCache",
  "similarCache",
  "ratingsCache",
  "mdblistRatingsCache",
  "trendingCache",
  "sourceFailoverCache",
  "sourceHealthCache",
  "homeRowCache",
  "seasonCountsCache",
  "discoverTaxonomyCache",
  "sourceServerCache",
  "iptvPlaybackHealth",
];

// User data that must survive a quota failure: mirrored to a JSON file in the
// main process (see src/ipc/userState.js) and restored when localStorage lost
// it. Caches and secrets are deliberately not mirrored.
export const USER_STATE_KEYS = [
  "watchEvents",
  "saved",
  "savedOrder",
  "progress",
  "continueDismissed",
  "hiddenTitles",
  "homeRowOrder",
  "homeRowVisible",
  "homeRowLabels",
  "homeCustomRows",
  "homeRemovedRows",
  "homeViewMode",
  "librarySort",
  "searchHistory",
  "startPage",
  "iptvFavorites",
];

const USER_STATE_SET = new Set(USER_STATE_KEYS);

const isQuotaError = (error) =>
  error?.name === "QuotaExceededError" ||
  error?.name === "NS_ERROR_DOM_QUOTA_REACHED" ||
  error?.code === 22 ||
  error?.code === 1014;

let _lastErrorReport = 0;

function reportStorageError(key, error) {
  const now = Date.now();
  // One report per 5 s: a burst of failing writes must not flood the UI.
  if (now - _lastErrorReport < 5000) return;
  _lastErrorReport = now;
  const detail = {
    key,
    quota: isQuotaError(error),
    message: String(error?.message || error || "unknown error"),
    usage: storage.usage(),
  };
  logger.error("storage write failed", detail);
  if (typeof window !== "undefined") {
    window.dispatchEvent(
      new CustomEvent("streambert:storage-error", { detail }),
    );
  }
}

function evictCaches(keep = 1) {
  let freed = 0;
  for (const key of CACHE_KEYS) {
    if (freed >= keep) break;
    const raw = localStorage.getItem(PREFIX + key);
    if (!raw) continue;
    freed += raw.length;
    localStorage.removeItem(PREFIX + key);
  }
  return freed;
}

let _mirrorTimer = null;

function scheduleMirror() {
  if (typeof window === "undefined" || !window.electron?.saveUserState) return;
  if (_mirrorTimer) clearTimeout(_mirrorTimer);
  _mirrorTimer = setTimeout(() => {
    _mirrorTimer = null;
    const data = {};
    for (const key of USER_STATE_KEYS) {
      const raw = localStorage.getItem(PREFIX + key);
      if (raw === null) continue;
      try {
        data[key] = JSON.parse(raw);
      } catch {
        // unparseable entries are skipped rather than mirrored
      }
    }
    window.electron.saveUserState(data).catch(() => {});
  }, 800);
}

export const storage = {
  get(key) {
    try {
      let raw = localStorage.getItem(PREFIX + key);
      // Legacy AllManga → HiAnime migration (settings saved by older versions)
      if (!raw && key === "hianimeDubMode") {
        raw = localStorage.getItem(PREFIX + "allmangaDubMode");
      }
      const value = raw ? JSON.parse(raw) : null;
      if (key === "playerSource" && value === "allmanga") return "hianime";
      return value;
    } catch {
      return null;
    }
  },
  set(key, value) {
    const raw = JSON.stringify(value);
    try {
      localStorage.setItem(PREFIX + key, raw);
    } catch (error) {
      if (isQuotaError(error)) {
        // Caches are rebuildable, user data is not: free space, then retry.
        evictCaches();
        try {
          localStorage.setItem(PREFIX + key, raw);
        } catch (retryError) {
          reportStorageError(key, retryError);
          return false;
        }
      } else {
        reportStorageError(key, error);
        return false;
      }
    }
    if (USER_STATE_SET.has(key)) scheduleMirror();
    return true;
  },
  remove(key) {
    try {
      localStorage.removeItem(PREFIX + key);
    } catch {}
    if (USER_STATE_SET.has(key)) scheduleMirror();
  },
  // Remove all streambert_ keys (used by reset)
  clearAll() {
    try {
      Object.keys(localStorage)
        .filter((k) => k.startsWith(PREFIX))
        .forEach((k) => localStorage.removeItem(k));
    } catch {}
  },
  /** Approximate bytes used by the app, per key and in total. */
  usage() {
    const byKey = {};
    let total = 0;
    try {
      for (const key of Object.keys(localStorage)) {
        if (!key.startsWith(PREFIX)) continue;
        const size = (localStorage.getItem(key) || "").length * 2;
        byKey[key.slice(PREFIX.length)] = size;
        total += size;
      }
    } catch {}
    return { total, byKey };
  },
};

/**
 * Restore user data from the main-process mirror when localStorage lost it
 * (quota eviction, a cleared profile, a failed write). Keys that exist locally
 * always win, so this never overwrites newer state.
 * @returns {Promise<string[]>} keys that were restored
 */
export async function hydrateUserState() {
  if (typeof window === "undefined" || !window.electron?.loadUserState) return [];
  let data = null;
  try {
    data = await window.electron.loadUserState();
  } catch {
    return [];
  }
  if (!data || typeof data !== "object") return [];
  const restored = [];
  for (const key of USER_STATE_KEYS) {
    if (data[key] === undefined) continue;
    try {
      if (localStorage.getItem(PREFIX + key) !== null) continue;
      localStorage.setItem(PREFIX + key, JSON.stringify(data[key]));
      restored.push(key);
    } catch {
      // A quota error here must not block startup.
    }
  }
  return restored;
}

/**
 * Drop resume positions (`dlTime_*`) that no longer belong to anything.
 * They used to accumulate forever: one key per episode ever played.
 * @param {Set<string>} keepKeys progress keys that still exist
 * @returns {number} number of keys removed
 */
export function pruneResumeTimes(keepKeys) {
  let removed = 0;
  try {
    for (const key of Object.keys(localStorage)) {
      if (!key.startsWith("dlTime_")) continue;
      const progressKey = key.slice("dlTime_".length);
      if (keepKeys?.has(progressKey)) continue;
      localStorage.removeItem(key);
      removed += 1;
    }
  } catch {}
  return removed;
}

// Centralised storage key registry
export const STORAGE_KEYS = {
  API_KEY: "apikey",
  UPDATE_SOURCE: "updateSource",
  PLAYER_SOURCE: "playerSource",
  HIANIME_DUB_MODE: "hianimeDubMode",
  WATCH_PROGRESS: "progress",
  WATCHED: "watched",
  WATCHED_ITEMS: "watchedItems",
  // Single watch-event store (history + watched are derived from it)
  WATCH_EVENTS: "watchEvents",
  HISTORY: "history",
  CONTINUE_DISMISSED: "continueDismissed",
  // Titles the user hid from Home / Discover rows
  HIDDEN_TITLES: "hiddenTitles",
  // "watched" (default) | "started" | "off"
  HIDE_WATCHED: "hideWatched",
  // TMDB season → episode counts, used by Next Up
  SEASON_COUNTS_CACHE: "seasonCountsCache",
  SAVED: "saved",
  SAVED_ORDER: "savedOrder",
  LOCAL_FILES: "localFiles",
  DOWNLOAD_PATH: "downloadPath",
  DOWNLOADER_FOLDER: "downloaderFolder",
  START_PAGE: "startPage",
  AGE_LIMIT: "ageLimit",
  RATING_COUNTRY: "ratingCountry",
  WATCHED_THRESHOLD: "watchedThreshold",
  HOME_ROW_ORDER: "homeRowOrder",
  HOME_ROW_VISIBLE: "homeRowVisible",
  HOME_VIEW_MODE: "homeViewMode",
  HOME_CUSTOM_SHELVES: "homeCustomShelves",
  // Rows the user added (MDBList lists) and built-in rows they removed
  HOME_CUSTOM_ROWS: "homeCustomRows",
  HOME_REMOVED_ROWS: "homeRemovedRows",
  HOME_ROW_LABELS: "homeRowLabels",
  // MDBList integration
  MDBLIST_API_KEY: "mdblistApiKey",
  MDBLIST_ROWS_ENABLED: "mdblistRowsEnabled",
  MDBLIST_HIDE_UNRELEASED: "mdblistHideUnreleased",
  AUTO_CHECK_UPDATES: "autoCheckUpdates",
  // Subtitle settings
  SUBTITLE_ENABLED: "subtitleDownload",
  SUBTITLE_LANG: "subtitleLang",
  // NOTE: SUBDL_API_KEY, WYZIE_API_KEY and API_KEY are stored encrypted via secureStorage
  SUBDL_API_KEY: "subdlApiKey",
  WYZIE_API_KEY: "wyzieApiKey",
  // Appearance & behaviour
  ACCENT_COLOR: "accentColor",
  ACCENT_IN_PLAYER: "accentInPlayer",
  THEME: "theme",
  CUSTOM_THEME_VARS: "customThemeVars",
  FONT_SIZE: "fontSize",
  COMPACT_MODE: "compactMode",
  REDUCE_ANIMATIONS: "reduceAnimations",
  LIBRARY_SORT: "librarySort",
  HISTORY_ENABLED: "historyEnabled",
  // Notification preferences
  NOTIFY_DOWNLOAD_COMPLETE: "notifyDownloadComplete",
  NOTIFY_NEW_EPISODE: "notifyNewEpisode",
  // TMDB metadata lang (BCP-47 locale, e.g. "de-DE")
  TMDB_LANG: "tmdbLang",
  // Intro skip (anime only, HiAnime source)
  // Values: "off" | "auto" | "manual"
  INTRO_SKIP_MODE: "introSkipMode",
  // Autoplay next preferences
  AUTOPLAY_NEXT_ENABLED: "autoplayNextEnabled",
  AUTOPLAY_NEXT_DURATION: "autoplayNextDuration",
  AUTOPLAY_NEXT_LAYOUT: "autoplayNextLayout",
  // Download page UI preferences
  DL_SORT_BY: "dlSortBy",
  DL_SORT_DIR: "dlSortDir",
  DL_SHOW_UNTRACKED: "dlShowUntracked",
  // Cache for new-episode startup check
  EPISODE_RELEASE_CACHE: "episodeReleaseCache",
  // Per-episode fallback source when the default (typically HiAnime) lacks
  // the title. Shape: { [epKey]: sourceId }.
  SOURCE_FAILOVER_CACHE: "sourceFailoverCache",
  // Discord Rich Presence
  DISCORD_RPC_ENABLED: "discordRpcEnabled",
  DISCORD_RPC_SHOW_COVER: "discordRpcShowCover",
  DISCORD_RPC_SHOW_TIMESTAMP: "discordRpcShowTimestamp",
  DISCORD_RPC_SHOW_BUTTON: "discordRpcShowButton",
  // Controller / gamepad navigation
  GAMEPAD_ENABLED: "gamepadEnabled",
};

export const getApiKey = () => storage.get(STORAGE_KEYS.API_KEY);

// ── Source failover cache ────────────────────────────────────────────────────
// HiAnime doesn't always have every episode; rather than nag the user every
// time, remember the working alternate source per (tmdbId, season, ep, dub).
// Max 200 entries
const FAILOVER_CACHE_MAX = 200;

export const getFailoverSource = (epKey) => {
  const cache = storage.get(STORAGE_KEYS.SOURCE_FAILOVER_CACHE) || {};
  return cache[epKey]?.sourceId || null;
};

export const setFailoverSource = (epKey, sourceId) => {
  const cache = storage.get(STORAGE_KEYS.SOURCE_FAILOVER_CACHE) || {};
  // Evict oldest entries when at capacity (insertion order via Object.keys)
  const keys = Object.keys(cache);
  if (keys.length >= FAILOVER_CACHE_MAX) {
    const evict = keys.slice(0, keys.length - FAILOVER_CACHE_MAX + 1);
    evict.forEach((k) => delete cache[k]);
  }
  cache[epKey] = { sourceId, ts: Date.now() };
  storage.set(STORAGE_KEYS.SOURCE_FAILOVER_CACHE, cache);
};

export const clearFailoverSource = (epKey) => {
  const cache = storage.get(STORAGE_KEYS.SOURCE_FAILOVER_CACHE) || {};
  if (cache[epKey] !== undefined) {
    delete cache[epKey];
    storage.set(STORAGE_KEYS.SOURCE_FAILOVER_CACHE, cache);
  }
};

// ── Shared helpers ────────────────────────────────────────────────────────────

/** True when running inside Electron (contextBridge exposed). */
export const isElectron = typeof window !== "undefined" && !!window.electron;

/** Format a byte count into a human-readable string. */
export function formatBytes(bytes) {
  if (bytes === null || bytes === undefined) return "…";
  if (bytes === -1) return null; // unavailable
  if (bytes === 0) return "0 B";
  if (bytes < 1024) return bytes + " B";
  if (bytes < 1024 * 1024) return (bytes / 1024).toFixed(1) + " KB";
  if (bytes < 1024 * 1024 * 1024)
    return (bytes / (1024 * 1024)).toFixed(1) + " MB";
  return (bytes / (1024 * 1024 * 1024)).toFixed(2) + " GB";
}

// ── Secure storage for sensitive keys ────────────────────────────────────────
// Uses Electron safeStorage (OS keychain / DPAPI / libsecret).
// All methods are async. Non-Electron environments silently fall back to no-op.
//
// Sensitive keys managed here (NOT stored in localStorage):
//   "apikey"      - TMDB API key
//   "subdlApiKey" - SubDL API key
//   "wyzieApiKey" - Wyzie API key

const _isElectronSecure =
  typeof window !== "undefined" && !!window.electron?.secureGet;

export const secureStorage = {
  /** Read an encrypted value. Returns null if not set. */
  async get(key) {
    if (!_isElectronSecure) return null;
    return window.electron.secureGet(key);
  },

  /** Write an encrypted value. Pass null/empty to delete. */
  async set(key, value) {
    if (!_isElectronSecure) return;
    return window.electron.secureSet(key, value ?? "");
  },
};

/**
 * Clears all app caches, Electron browser cache, AniList, EpisodeGroup,
 * AniSkip, and dlDur_ keys. Single source of truth used by Settings
 * "Clear Cache" button and post-update cache clearing in App.jsx.
 */
export async function clearAppCaches() {
  if (isElectron) {
    try {
      await window.electron.clearAppCache();
    } catch {}
  }
  localStorage.removeItem("streambert_anilistCache");
  localStorage.removeItem("streambert_episodeGroupCache");
  localStorage.removeItem("streambert_aniskipCache");
  localStorage.removeItem("streambert_mediaMetaCache");
  localStorage.removeItem("streambert_similarCache");
  // Superseded by streambert_mediaMetaCache
  localStorage.removeItem("streambert_tmdbMetaCache");
  for (const key of Object.keys(localStorage)) {
    if (key.startsWith("dlDur_")) localStorage.removeItem(key);
  }
}
