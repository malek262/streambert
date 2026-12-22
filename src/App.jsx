/* global gc */
import {
  useState,
  useEffect,
  useCallback,
  useMemo,
  useRef,
  lazy,
  Suspense,
} from "react";
import { useTranslation } from "react-i18next";
import i18n from "./i18n";
import ErrorBoundary from "./components/ErrorBoundary";
import KeyboardShortcutsModal from "./components/KeyboardShortcutsModal";
import WindowTitlebar from "./components/WindowTitlebar";
import { storage, secureStorage, STORAGE_KEYS } from "./utils/storage";
import { configureBrands } from "./utils/useBrands";
import {
  applyAccentColor,
  applyTheme,
  ACCENT_PRESETS,
} from "./utils/appearance";
import { collectBackupData } from "./utils/backup";
import { tmdbFetch, setApiErrorHandlers, imgUrl } from "./utils/api";
import { getCachedRatings } from "./utils/mdblist";
import { clearAppCaches } from "./utils/storage";
import { resetRendererCaches } from "./utils/cacheReset";
import {
  readDiscordRpcSettings,
  applyDiscordRpcEnabled,
  sendWatchingActivity,
  sendIdleActivity,
  clearActivity as clearDiscordActivity,
} from "./utils/discordPresence";

import Sidebar from "./components/Sidebar";
import usePageScroll from "./utils/usePageScroll";
import { orderWithShortcuts, setShortcut } from "./utils/sidebar.mjs";
import { applyArabicProviderDirectory } from "./utils/playerSources.mjs";
import SearchModal from "./components/SearchModal";
import SetupScreen from "./components/SetupScreen";
import CloseConfirmModal from "./components/CloseConfirmModal";
import UpdateModal from "./components/UpdateModal";
import { useGamepadNav } from "./utils/useGamepadNav";
import {
  mediaKeyFromProgressKey,
  mediaKeyOf,
} from "./utils/historyGroup.mjs";
import { parseWatchedKey } from "./utils/watchedGroup.mjs";
import {
  EVENT_SOURCE,
  eventKey,
  eventsToHistory,
  eventsToWatched,
  eventsToWatchedItems,
  makeWatchEvent,
  removeWatchEvent,
  removeWatchEventsForTitle,
  setWatchedFlag,
  upsertWatchEvent,
} from "./utils/watchEvents.mjs";
import { loadEvents, persistEvents } from "./utils/watchStore";
import {
  buildHistoryTitleKeys,
  buildWatchedTitleKeys,
} from "./utils/watchedFilter.mjs";
import { buildContinueRows } from "./utils/continueWatching.mjs";
import useSeasonCounts from "./utils/useSeasonCounts";
import { hydrateUserState, pruneResumeTimes } from "./utils/storage";
import { logger } from "./utils/logger";
import { capabilities } from "./platform/capabilities.js";

// Lazy-loaded pages: each chunk is only downloaded when the user first visits
const HomePage = lazy(() => import("./pages/HomePage"));
const MoviePage = lazy(() => import("./pages/MoviePage"));
const TVPage = lazy(() => import("./pages/TVPage"));
const LibraryPage = lazy(() => import("./pages/LibraryPage"));
const SettingsPage = lazy(() => import("./pages/SettingsPage"));
const DownloadsPage = lazy(() => import("./pages/DownloadsPage"));
const DiscoverPage = lazy(() => import("./pages/DiscoverPage"));
const PersonPage = lazy(() => import("./pages/PersonPage"));
const IPTVPage = lazy(() => import("./pages/IPTVPage"));
import {
  checkForUpdatesWithFallback,
  DEFAULT_UPDATE_SOURCE,
} from "./utils/updates";

// Backoff between automatic retries of the trending fetch.
const TRENDING_RETRY_DELAYS = [1500, 4000, 9000];

// Pages that have a rail item in the sidebar
const RAIL_PAGES = [
  "home",
  "discover",
  "iptv",
  "history",
  "downloads",
  "settings",
];

export default function App() {
  const { t } = useTranslation();
  // apiKey loaded async from secure storage (OS keychain)
  const [apiKey, setApiKey] = useState(null);

  // The detail row resolves production companies from TMDB; the store needs the key.
  useEffect(() => {
    configureBrands(apiKey);
  }, [apiKey]);

  // The provider directory (seeds / domains) ships inside the app and is
  // refreshed from the repository by the main process. Reading it here keeps a
  // provider the directory turned off out of the source pickers.
  useEffect(() => {
    let alive = true;
    const apply = status => {
      if (alive && status) applyArabicProviderDirectory(status);
    };
    const check = () => window.electron?.refreshArabicProviders?.().then(apply).catch(() => {});
    window.electron?.getArabicProviders?.().then(apply).catch(() => {}).finally(() => { if (alive) check(); });
    // The registry enforces the daily interval, also across app restarts.
    const timer = setInterval(check, 3600000);
    return () => {
      alive = false;
      clearInterval(timer);
    };
  }, []);
  const [apiKeyLoaded, setApiKeyLoaded] = useState(false);
  const [skipped, setSkipped] = useState(false);
  const [apiKeyStatus, setApiKeyStatus] = useState("checking"); // 'checking' | 'ok' | 'invalid_token' | 'unreachable'
  const [page, setPage] = useState(() => storage.get("startPage") || "home");
  const [selected, setSelected] = useState(null);
  const [showSearch, setShowSearch] = useState(false);
  const [dlSearchOpen, setDlSearchOpen] = useState(false);
  const [librarySort, setLibrarySort] = useState(
    () => storage.get(STORAGE_KEYS.LIBRARY_SORT) || "manual",
  );
  const [showShortcuts, setShowShortcuts] = useState(false);
  const [platform, setPlatform] = useState(null);

  // Navigation history stack for Ctrl+Z back navigation
  const [navStack, setNavStack] = useState([]);
  // A title opened from a watchlist thumbnail keeps no rail section active
  const [openedFromWatchlist, setOpenedFromWatchlist] = useState(false);

  const [saved, setSaved] = useState(() => storage.get("saved") || {});
  // Separate order array for drag-and-drop reordering
  const [savedOrder, setSavedOrder] = useState(
    () => storage.get("savedOrder") || null,
  );
  const [progress, setProgress] = useState(() => storage.get("progress") || {});
  // One store for everything the user watched: history rows, watched flags and
  // their metadata are all derived from these events (see utils/watchEvents).
  const [events, setEvents] = useState(loadEvents);
  const history = useMemo(() => eventsToHistory(events), [events]);
  const watched = useMemo(() => eventsToWatched(events), [events]);
  const watchedItems = useMemo(() => eventsToWatchedItems(events), [events]);
  // Titles the user removed from Continue Watching. Cleared again as soon as
  // new progress arrives for them, so the row is a view of the data, not a
  // second copy of it.
  const [dismissed, setDismissed] = useState(
    () => storage.get(STORAGE_KEYS.CONTINUE_DISMISSED) || {},
  );
  // Titles the user hid from every Home / Discover row.
  const [hiddenTitles, setHiddenTitles] = useState(
    () => storage.get(STORAGE_KEYS.HIDDEN_TITLES) || {},
  );
  const [hideWatchedMode, setHideWatchedMode] = useState(
    () => storage.get(STORAGE_KEYS.HIDE_WATCHED) || "watched",
  );
  const [storageError, setStorageError] = useState(null);
  const [toast, setToast] = useState(null);
  const [updateBanner, setUpdateBanner] = useState(null);
  const [showUpdateModal, setShowUpdateModal] = useState(false);
  // null | "checking" | { entries: object[] } | "none"
  const [episodeCheckStatus, setEpisodeCheckStatus] = useState(null);
  const episodeDismissTimerRef = useRef(null);

  const [trending, setTrending] = useState([]);
  const [trendingTV, setTrendingTV] = useState([]);
  const [loadingHome, setLoadingHome] = useState(false);
  // null | { stale: boolean } – a failed fetch used to leave a blank home
  const [trendingError, setTrendingError] = useState(null);
  const [offline, setOffline] = useState(() => !navigator.onLine);

  // ── Player accent + subtitle lang ─────────────────────────────────────────
  // Computed once here and passed as a prop to MoviePage / TVPage so neither
  // page needs to touch storage.  Refreshed via "streambert:player-settings-changed".
  const readPlayerSettings = () => {
    const accentId = storage.get(STORAGE_KEYS.ACCENT_COLOR) || "red";
    const inPlayer = storage.get(STORAGE_KEYS.ACCENT_IN_PLAYER) !== false; // default true
    const accentHex = inPlayer
      ? (ACCENT_PRESETS.find((p) => p.id === accentId)?.color ?? null)
      : null;
    const subtitleLang = storage.get(STORAGE_KEYS.SUBTITLE_LANG) || null;
    return { accentColor: accentHex, subtitleLang };
  };
  const [playerSettings, setPlayerSettings] = useState(readPlayerSettings);

  // ── Discord Rich Presence ──────────────────────────────────────────────────
  // Off by default. `watchingEpisode` is filled in by TVPage (season/episode
  // of whatever is currently open) via onEpisodeChange; MoviePage needs no
  // extra data since title/poster already live on `selected`.
  const [discordSettings, setDiscordSettings] = useState(
    readDiscordRpcSettings,
  );
  const [watchingEpisode, setWatchingEpisode] = useState(null);
  const watchStartRef = useRef(null);

  // ── Scheduled backup: run on startup if due ─────────────────────────────────
  useEffect(() => {
    if (!window.electron?.onScheduledBackupRequested) return;
    const handler = window.electron.onScheduledBackupRequested(async () => {
      try {
        const settings = await window.electron.getScheduledBackupSettings();
        if (!settings?.enabled || !settings?.path) return;
        const data = collectBackupData();
        await window.electron.performScheduledBackup({ data, settings });
      } catch {
        // silently ignore errors on scheduled backup
      }
    });
    return () => window.electron.offScheduledBackupRequested(handler);
  }, []);

  // ── Post-update cache flush ───────────────────────────────────────────────
  // On every start, compare the running version against the last-seen version.
  // If they differ the app was just updated -> clear all caches to prevent problems
  useEffect(() => {
    if (!window.electron?.getAppVersion) return;
    window.electron.getAppVersion().then((version) => {
      const lastVersion = localStorage.getItem("streambert_lastVersion");
      if (lastVersion && lastVersion !== version) {
        clearAppCaches();
        resetRendererCaches();
      }
      localStorage.setItem("streambert_lastVersion", version);
    });
  }, []);

  // ── Restore user data from the main-process mirror ───────────────────────
  // localStorage can lose data (quota, a cleared profile). Anything the mirror
  // still has is written back before the first render that uses it.
  useEffect(() => {
    let mounted = true;
    hydrateUserState().then((restored) => {
      if (!mounted || !restored.length) return;
      setEvents(loadEvents());
      setSaved(storage.get("saved") || {});
      setSavedOrder(storage.get("savedOrder") || null);
      setProgress(storage.get("progress") || {});
      setDismissed(storage.get(STORAGE_KEYS.CONTINUE_DISMISSED) || {});
      setHiddenTitles(storage.get(STORAGE_KEYS.HIDDEN_TITLES) || {});
    });
    return () => {
      mounted = false;
    };
  }, []);

  // ── Resume positions that no longer belong to anything ───────────────────
  // `dlTime_*` used to grow forever: one key per episode ever played.
  useEffect(() => {
    const keep = new Set([
      ...Object.keys(progress || {}),
      ...events.map((event) => eventKey(event)),
    ]);
    pruneResumeTimes(keep);
    // Only on mount and when the event list changes shape.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [events.length]);

  // ── Surface storage failures ─────────────────────────────────────────────
  useEffect(() => {
    const handler = (event) => setStorageError(event.detail || { key: "unknown" });
    window.addEventListener("streambert:storage-error", handler);
    return () => window.removeEventListener("streambert:storage-error", handler);
  }, []);

  // ── "Hide watched" mode changed in Settings ──────────────────────────────
  useEffect(() => {
    const handler = () =>
      setHideWatchedMode(storage.get(STORAGE_KEYS.HIDE_WATCHED) || "watched");
    window.addEventListener("streambert:hide-watched-changed", handler);
    return () =>
      window.removeEventListener("streambert:hide-watched-changed", handler);
  }, []);

  // ── Startup update check ─────────────────────────────────────────────────
  useEffect(() => {
    if (!storage.get("autoCheckUpdates")) return;
    const source =
      storage.get(STORAGE_KEYS.UPDATE_SOURCE) || DEFAULT_UPDATE_SOURCE;
    checkForUpdatesWithFallback(source)
      .then((r) => {
        if (r.hasUpdate) setUpdateBanner(r);
      })
      .catch(() => {}); // silently ignore network errors on startup
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // ── Startup: new-episode notification check ──────────────────────────────
  // Only runs once the API key has been loaded from secure storage (i.e. the
  // app is fully started and past the setup screen). Shows an in-app status
  // pill while checking, then either a result card or a brief "nothing new" message.
  useEffect(() => {
    if (!apiKeyLoaded) return;
    const notifyPref = storage.get(STORAGE_KEYS.NOTIFY_NEW_EPISODE);
    if (notifyPref === false || notifyPref === 0) return;

    let cancelled = false;

    async function checkNewEpisodes() {
      // Small grace period so the UI has fully painted before start
      await new Promise((r) => setTimeout(r, 1200));
      if (cancelled) return;

      if (!apiKey || cancelled) return;

      const tvSeries = Object.values(saved).filter(
        (item) => item && item.media_type === "tv" && item.id,
      );
      if (!tvSeries.length) return;

      // Only re-check entries older than 12 h
      const cache = storage.get(STORAGE_KEYS.EPISODE_RELEASE_CACHE) || {};
      const now = Date.now();
      const CACHE_TTL = 12 * 60 * 60 * 1000;
      const toCheck = tvSeries.filter(
        (s) => !cache[s.id] || now - (cache[s.id].checkedAt || 0) > CACHE_TTL,
      );

      if (!toCheck.length) {
        setEpisodeCheckStatus("none");
        episodeDismissTimerRef.current = setTimeout(() => {
          if (!cancelled) setEpisodeCheckStatus(null);
        }, 2000);
        return;
      }

      // Only show loading pill when there's actually something to check
      setEpisodeCheckStatus("checking");

      const BATCH = 3;
      // Each entry: { title, season, id, seriesItem }
      const newEpisodeEntries = [];

      for (let i = 0; i < toCheck.length && !cancelled; i += BATCH) {
        const batch = toCheck.slice(i, i + BATCH);
        await Promise.all(
          batch.map(async (series) => {
            try {
              const data = await tmdbFetch(`/tv/${series.id}`, apiKey);
              if (cancelled) return;

              const prev = cache[series.id] || {};
              const lastEp = data.last_episode_to_air;
              const lastDate = lastEp?.air_date || null;
              const isFirstCheck = !prev.checkedAt;

              // Parse air_date strings as local midnight to avoid UTC offset issues
              const parseLocalDate = (d) => {
                if (!d) return null;
                const [y, m, day] = d.split("-").map(Number);
                return new Date(y, m - 1, day);
              };

              const todayLocal = new Date();
              todayLocal.setHours(0, 0, 0, 0);
              const sevenDaysAgo = new Date(todayLocal);
              sevenDaysAgo.setDate(sevenDaysAgo.getDate() - 7);

              if (isFirstCheck) {
                // First time: notify if latest episode aired in last 7 days
                const lastParsed = parseLocalDate(lastDate);
                if (lastParsed && lastParsed >= sevenDaysAgo) {
                  newEpisodeEntries.push({
                    title:
                      series.title ||
                      series.name ||
                      data.name ||
                      i18n.t("app.unknownSeries"),
                    season: lastEp?.season_number ?? null,
                    id: series.id,
                    seriesItem: series,
                  });
                }
              } else {
                // Subsequent checks: notify when last_episode_to_air changed
                // (new episode aired) compared to what got cached.
                // Migration: old cache entries only have nextEpDate, not lastEpDate.
                // In that case treat as first check to avoid false positives.
                const prevLastDate = prev.lastEpDate ?? null;
                const isMigratingOldCache =
                  prev.checkedAt && prevLastDate === null;

                if (isMigratingOldCache) {
                  // Just update the cache with lastEpDat
                } else {
                  const lastParsed = parseLocalDate(lastDate);
                  const prevParsed = parseLocalDate(prevLastDate);

                  const isNewEpisode =
                    lastDate &&
                    lastDate !== prevLastDate &&
                    lastParsed &&
                    lastParsed >= sevenDaysAgo &&
                    (!prevParsed || lastParsed > prevParsed);

                  if (isNewEpisode) {
                    newEpisodeEntries.push({
                      title:
                        series.title ||
                        series.name ||
                        data.name ||
                        i18n.t("app.unknownSeries"),
                      season: lastEp?.season_number ?? null,
                      id: series.id,
                      seriesItem: series,
                    });
                  }
                }
              }

              cache[series.id] = {
                lastEpDate: lastDate,
                // keep nextEpDate for reference but don't use it for detection
                nextEpDate: data.next_episode_to_air?.air_date || null,
                checkedAt: now,
              };
            } catch {}
          }),
        );
        if (i + BATCH < toCheck.length && !cancelled) {
          await new Promise((r) => setTimeout(r, 400));
        }
      }

      if (cancelled) return;

      storage.set(STORAGE_KEYS.EPISODE_RELEASE_CACHE, cache);

      if (newEpisodeEntries.length === 0) {
        setEpisodeCheckStatus("none");
        // Auto-dismiss after 2 s
        episodeDismissTimerRef.current = setTimeout(() => {
          if (!cancelled) setEpisodeCheckStatus(null);
        }, 2000);
        return;
      }

      // Show in-app result card
      setEpisodeCheckStatus({ entries: newEpisodeEntries });

      // Also fire OS notification
      if (window.electron?.showNotification) {
        const names = newEpisodeEntries.map((e) => e.title);
        const body =
          names.length === 1
            ? i18n.t("app.notify.newEpisodeSingle", { name: names[0] })
            : names.length > 3
              ? i18n.t("app.notify.newEpisodesMultiMore", {
                  names: names.slice(0, 3).join(", "),
                  more: names.length - 3,
                })
              : i18n.t("app.notify.newEpisodesMulti", {
                  names: names.join(", "),
                });
        window.electron.showNotification({
          title: i18n.t("app.notify.newEpisodesTitle"),
          body,
          silent: false,
        });
      }
    }

    checkNewEpisodes().catch(() => {
      if (!cancelled) setEpisodeCheckStatus(null);
    });
    return () => {
      cancelled = true;
      clearTimeout(episodeDismissTimerRef.current);
    };
  }, [apiKeyLoaded]);

  // ── Downloads state ──────────────────────────────────────────────────────
  const [downloads, setDownloads] = useState([]);
  const [highlightDownload, setHighlightDownload] = useState(null);
  const [closeConfirm, setCloseConfirm] = useState(null); // { count }

  // ── Load API key from secure storage on startup ──
  useEffect(() => {
    let mounted = true;
    secureStorage.get("apikey").then((val) => {
      if (!mounted) return;
      setApiKey(val || null);
      setApiKeyLoaded(true);
    });
    return () => {
      mounted = false;
    };
  }, []);

  // ── Detect platform for Windows titlebar ──────────────────────────────────
  useEffect(() => {
    if (!window.electron?.getPlatform) return;
    let mounted = true;
    window.electron.getPlatform().then((p) => {
      if (!mounted) return;
      setPlatform(p);
      if (p === "win32" || p === "linux") {
        document.documentElement.setAttribute("data-win-titlebar", "1");
      }
    });
    return () => {
      mounted = false;
    };
  }, []);

  // Listen for close confirmation request from main process
  useEffect(() => {
    if (!window.electron) return;
    const handler = window.electron.onConfirmClose((data) =>
      setCloseConfirm(data),
    );
    return () => window.electron.offConfirmClose(handler);
  }, []);

  // ── Register global API error handlers ──────────────────────────────────
  // Fire on any tmdbFetch call that returns 401/403 or network failure
  useEffect(() => {
    setApiErrorHandlers(
      () => setApiKeyStatus("invalid_token"), // 401 / 403
      () => setApiKeyStatus("unreachable"), // network failure
    );
  }, []);

  // ── Validate stored API key on startup ───────────────────────────────────
  useEffect(() => {
    if (!apiKey) {
      setApiKeyStatus("ok");
      return;
    }
    setApiKeyStatus("checking");
    const controller = new AbortController();
    fetch("https://api.themoviedb.org/3/configuration", {
      headers: { Authorization: `Bearer ${apiKey}` },
      signal: controller.signal,
    })
      .then((res) => {
        if (res.status === 401 || res.status === 403)
          setApiKeyStatus("invalid_token");
        else setApiKeyStatus("ok");
      })
      .catch((err) => {
        if (err.name === "AbortError") return;
        setApiKeyStatus("unreachable");
      });
    return () => controller.abort();
  }, [apiKey]);

  // Load persisted downloads on startup + immediately prune missing files
  useEffect(() => {
    if (!window.electron) return;
    let mounted = true;
    if (!capabilities.downloads) return;
    window.electron.getDownloads().then(async (list) => {
      if (!mounted || !Array.isArray(list)) return;

      const pruned = [...list];
      const toRemove = new Set();

      await Promise.all(
        pruned.map(async (d) => {
          if (d.status !== "completed" || !d.filePath) return;
          const exists = await window.electron.fileExists(d.filePath);
          if (!exists) {
            // File gone, remove from registry silently
            window.electron.deleteDownload({ id: d.id, filePath: null });
            toRemove.add(d.id);
            return;
          }
          // Prune subtitle paths that no longer exist
          if (
            d.subtitlePaths?.length > 0 &&
            window.electron.pruneSubtitlePaths
          ) {
            const res = await window.electron.pruneSubtitlePaths(d.id);
            if (res?.ok) d.subtitlePaths = res.subtitlePaths;
          }
        }),
      );

      if (mounted) setDownloads(pruned.filter((d) => !toRemove.has(d.id)));
    });
    return () => {
      mounted = false;
    };
  }, []);

  // Listen for live progress events from main process
  useEffect(() => {
    if (!window.electron) return;
    if (!capabilities.downloads) return undefined;
    const handler = window.electron.onDownloadProgress((update) => {
      // ── Desktop notification ──────────────────────
      if (
        update.status === "completed" &&
        storage.get(STORAGE_KEYS.NOTIFY_DOWNLOAD_COMPLETE) !== false &&
        window.electron.showNotification
      ) {
        window.electron.showNotification({
          title: i18n.t("app.notify.downloadComplete"),
          body: update.name || i18n.t("app.notify.downloadFinished"),
          silent: false,
        });
      }

      setDownloads((prev) => {
        const idx = prev.findIndex((d) => d.id === update.id);
        if (idx === -1) {
          // Unknown id: either the entry was deleted (stale event after SIGKILL)
          // or a genuine race on first event.
          if (!update.name) return prev;
          return [update, ...prev];
        }
        const updated = [...prev];
        updated[idx] = { ...updated[idx], ...update };
        return updated;
      });
    });
    return () => window.electron.offDownloadProgress(handler);
  }, []);

  const handleDownloadStarted = useCallback((newEntry) => {
    setDownloads((prev) => {
      // Guard: if a progress event already added this id (race), just update it
      const idx = prev.findIndex((d) => d.id === newEntry.id);
      if (idx !== -1) {
        const updated = [...prev];
        updated[idx] = { ...updated[idx], ...newEntry };
        return updated;
      }
      return [newEntry, ...prev];
    });
  }, []);

  const handleDeleteDownload = useCallback((id) => {
    setDownloads((prev) => prev.filter((d) => d.id !== id));
  }, []);

  // Active download count for sidebar badge
  const activeDownloadCount = useMemo(
    () => downloads.filter((d) => d.status === "downloading").length,
    [downloads],
  );

  // ── Trending, single shared fetch fn avoids code duplication ────────────
  // Results are cached in localStorage for 30 min to avoid redundant API calls
  // and to keep trending data out of RAM between restarts.
  // The cache stores the active metadata language; if it differs from the
  // current setting the cache is treated as stale and data is re-fetched.
  const fetchTrending = useCallback(() => {
    if (!apiKey) return;
    const cached = storage.get("trendingCache");
    const CACHE_TTL = 30 * 60 * 1000; // 30 minutes
    const currentLang = storage.get(STORAGE_KEYS.TMDB_LANG) || "en-US";
    const cacheUsable = cached && cached.ts && cached.lang === currentLang;
    if (cacheUsable && Date.now() - cached.ts < CACHE_TTL) {
      setTrending(cached.movies || []);
      setTrendingTV(cached.tv || []);
      setTrendingError(null);
      return;
    }
    setLoadingHome(true);
    const fetchOnce = () =>
      Promise.all([
        tmdbFetch("/trending/movie/week", apiKey),
        tmdbFetch("/trending/tv/week", apiKey),
      ]);

    // Retry on its own first: a failed trending fetch used to leave the home
    // page blank until the user pressed retry.
    const withRetries = async () => {
      let lastError = null;
      for (let attempt = 0; attempt <= TRENDING_RETRY_DELAYS.length; attempt += 1) {
        try {
          return await fetchOnce();
        } catch (error) {
          lastError = error;
          if (attempt === TRENDING_RETRY_DELAYS.length) throw error;
          await new Promise((resolve) =>
            setTimeout(resolve, TRENDING_RETRY_DELAYS[attempt]),
          );
        }
      }
      throw lastError;
    };

    withRetries()
      .then(([m, t]) => {
        const movies = m.results || [];
        const tv = t.results || [];
        setTrending(movies);
        setTrendingTV(tv);
        setTrendingError(null);
        storage.set("trendingCache", {
          movies,
          tv,
          ts: Date.now(),
          lang: currentLang,
        });
      })
      .catch((error) => {
        logger.warn("trending fetch failed", { message: String(error?.message || error) });
        // Last-known-good: show the stale cache and say so, instead of a blank
        // home page with no explanation.
        if (cacheUsable) {
          setTrending(cached.movies || []);
          setTrendingTV(cached.tv || []);
          setTrendingError({ stale: true });
        } else {
          setTrending([]);
          setTrendingTV([]);
          setTrendingError({ stale: false });
        }
      })
      .finally(() => setLoadingHome(false));
  }, [apiKey]);

  useEffect(() => {
    if (offline || page !== "home") return;
    fetchTrending();
    const timer = setInterval(() => {
      if (!document.hidden) fetchTrending();
    }, 30 * 60 * 1000);
    return () => clearInterval(timer);
  }, [fetchTrending, offline, page]);

  const retryHome = useCallback(() => {
    if (offline) return;
    setTrendingError(null);
    fetchTrending();
  }, [offline, fetchTrending]);

  // ── Sync librarySort when changed from Settings ───────────────────────────
  useEffect(() => {
    const handler = (e) => setLibrarySort(e.detail);
    window.addEventListener("streambert:library-sort-changed", handler);
    return () =>
      window.removeEventListener("streambert:library-sort-changed", handler);
  }, []);

  // ── Re-fetch trending immediately when metadata language changes ──────────
  useEffect(() => {
    const handler = () => fetchTrending();
    window.addEventListener("streambert:tmdb-lang-changed", handler);
    return () =>
      window.removeEventListener("streambert:tmdb-lang-changed", handler);
  }, [fetchTrending]);

  // ── Refresh player settings (accent + subtitle lang) after save ───────────
  useEffect(() => {
    const handler = () => setPlayerSettings(readPlayerSettings());
    window.addEventListener("streambert:player-settings-changed", handler);
    return () =>
      window.removeEventListener("streambert:player-settings-changed", handler);
  }, []);

  // ── Discord Rich Presence: sync settings + connect/disconnect ─────────────
  useEffect(() => {
    applyDiscordRpcEnabled(discordSettings.enabled);
    if (!discordSettings.enabled) clearDiscordActivity();
  }, [discordSettings.enabled]);

  useEffect(() => {
    const handler = () => setDiscordSettings(readDiscordRpcSettings());
    window.addEventListener("streambert:discord-rpc-settings-changed", handler);
    return () =>
      window.removeEventListener(
        "streambert:discord-rpc-settings-changed",
        handler,
      );
  }, []);

  // Reset episode info + elapsed-time anchor whenever the open title changes
  useEffect(() => {
    setWatchingEpisode(null);
    watchStartRef.current = Date.now();
  }, [selected?.id, selected?.media_type]);

  // Push the current activity to Discord whenever what's on screen changes
  useEffect(() => {
    if (!discordSettings.enabled) return;
    if ((page === "movie" || page === "tv") && selected) {
      const title = selected.title || selected.name || "";
      let subtitle =
        page === "movie" ? i18n.t("app.discord.movie") : i18n.t("app.discord.series");
      if (page === "tv" && watchingEpisode) {
        subtitle = `S${watchingEpisode.season} · E${watchingEpisode.episode}`;
      }
      sendWatchingActivity(
        {
          title,
          subtitle,
          posterUrl: imgUrl(selected.poster_path, "w500"),
          startedAt: watchStartRef.current,
        },
        discordSettings,
      );
    } else {
      sendIdleActivity(discordSettings);
    }
  }, [page, selected, watchingEpisode, discordSettings]);
  useEffect(() => {
    // Accent colour
    const accent = storage.get(STORAGE_KEYS.ACCENT_COLOR) || "red";
    applyAccentColor(accent);
    // Theme
    const theme = storage.get(STORAGE_KEYS.THEME) || "dark";
    const customVars = storage.get(STORAGE_KEYS.CUSTOM_THEME_VARS) || null;
    applyTheme(theme, customVars);
    // Font size
    const font = storage.get(STORAGE_KEYS.FONT_SIZE) || "normal";
    const zoomMap = { sm: 0.85, normal: 1, lg: 1.15 };
    const factor = zoomMap[font] ?? 1;
    if (window.electron?.setZoomFactor) window.electron.setZoomFactor(factor);
    // Compact mode
    const compact = !!storage.get(STORAGE_KEYS.COMPACT_MODE);
    document.body.classList.toggle("compact-mode", compact);
    // Reduce animations
    const noAnim = !!storage.get(STORAGE_KEYS.REDUCE_ANIMATIONS);
    document.body.classList.toggle("no-anim", noAnim);
  }, []);
  useEffect(() => {
    const goOnline = () => setOffline(false);
    const goOffline = () => setOffline(true);
    window.addEventListener("online", goOnline);
    window.addEventListener("offline", goOffline);
    return () => {
      window.removeEventListener("online", goOnline);
      window.removeEventListener("offline", goOffline);
    };
  }, []);

  // ── Navigation ────────────────────────────────────────────────────────────
  // Refs so navigate/navigateBack never need page/selected as deps
  const pageRef = useRef(page);
  // Discover keeps its search, filters and results while a title is open: the
  // page stays mounted (hidden) for as long as a Discover entry is on the
  // navigation stack, and only a different category replaces it.
  const discoverCategory = useMemo(() => {
    if (page === "discover") return selected;
    for (let index = navStack.length - 1; index >= 0; index -= 1) {
      if (navStack[index].page === "discover") return navStack[index].selected;
    }
    return null;
  }, [page, selected, navStack]);
  const discoverKey = discoverCategory
    ? `${discoverCategory.kind || "discover"}:${discoverCategory.id || "default"}:${discoverCategory.mediaType || "movie"}`
    : null;
  const mainRef = usePageScroll(page, selected, discoverKey);
  const selectedRef = useRef(selected);
  useEffect(() => {
    pageRef.current = page;
  }, [page]);
  useEffect(() => {
    selectedRef.current = selected;
  }, [selected]);

  // Rail sections the sidebar can highlight. A movie/series page keeps the
  // nearest rail section of the navigation stack active; other pages map 1:1.
  const activePage = useMemo(() => {
    if (page !== "movie" && page !== "tv") return page;
    if (openedFromWatchlist) return null;
    for (let index = navStack.length - 1; index >= 0; index -= 1) {
      const previous = navStack[index].page;
      if (RAIL_PAGES.includes(previous)) return previous;
    }
    return null;
  }, [page, navStack, openedFromWatchlist]);

  const navigateBack = useCallback(() => {
    setOpenedFromWatchlist(false);
    setNavStack((prev) => {
      if (prev.length === 0) return prev;
      const last = prev[prev.length - 1];
      setPage(last.page);
      setSelected(last.selected);
      if (typeof gc === "function") {
        requestIdleCallback(() => gc(), { timeout: 2000 });
      }
      return prev.slice(0, -1);
    });
  }, []);

  const navigate = useCallback((pg, data = null, options = {}) => {
    setOpenedFromWatchlist(Boolean(options.fromWatchlist));
    if (pg === pageRef.current && data === selectedRef.current) {
      mainRef.current?.scrollTo({ top: 0, behavior: "instant" });
      setShowSearch(false);
      return;
    }
    setNavStack((prev) => [
      ...prev,
      { page: pageRef.current, selected: selectedRef.current },
    ]);
    setSelected(data);
    setPage(pg);
    setShowSearch(false);
    // After navigating away, the previous page's component unmounts
    if (typeof gc === "function") {
      requestIdleCallback(() => gc(), { timeout: 2000 });
    }
  }, []);

  // ── Keyboard shortcuts ────────────────────────────────────────────────────
  useEffect(() => {
    const handler = (e) => {
      if ((e.metaKey || e.ctrlKey) && e.key === "f") {
        e.preventDefault();
        setShowSearch(true);
      }
      if ((e.metaKey || e.ctrlKey) && e.key === "k") {
        if (pageRef.current === "downloads") {
          e.preventDefault();
          setDlSearchOpen(true);
        }
      }
      if (e.key === "Escape") {
        setShowSearch(false);
        setShowShortcuts(false);
      }
      if (e.key === "?" && !e.ctrlKey && !e.metaKey) {
        const tag = (e.target?.tagName || "").toUpperCase();
        if (tag !== "INPUT" && tag !== "TEXTAREA") {
          e.preventDefault();
          setShowShortcuts((v) => !v);
        }
      }
      // Ctrl+Z / Cmd+Z → navigate back
      if ((e.metaKey || e.ctrlKey) && e.key === "z" && !e.shiftKey) {
        e.preventDefault();
        navigateBack();
      }
      if ((e.metaKey || e.ctrlKey) && e.key === "r") {
        e.preventDefault();
        window.location.reload();
      }
    };
    window.addEventListener("keydown", handler);
    return () => window.removeEventListener("keydown", handler);
  }, [navigateBack]);

  // ── Android TV: the host asks the page before it leaves the app ──────────
  useEffect(() => {
    if (!capabilities.tv) return undefined;
    const host = window.__STREAMBERT_TV__;
    if (!host) return undefined;
    host.backHandler = () => {
      if (navStack.length === 0) return false;
      navigateBack();
      return true;
    };
    host.searchHandler = () => setShowSearch(true);
    return () => {
      host.backHandler = null;
      host.searchHandler = null;
    };
  }, [navStack, navigateBack]);

  // ── Controller / gamepad navigation ─────────────────────────────────────
  const [gamepadEnabled, setGamepadEnabled] = useState(
    () => storage.get(STORAGE_KEYS.GAMEPAD_ENABLED) !== false, // default on
  );
  useEffect(() => {
    const handler = () =>
      setGamepadEnabled(storage.get(STORAGE_KEYS.GAMEPAD_ENABLED) !== false);
    window.addEventListener("streambert:gamepad-settings-changed", handler);
    return () =>
      window.removeEventListener(
        "streambert:gamepad-settings-changed",
        handler,
      );
  }, []);
  const gamepadToastedRef = useRef(false);
  const { connected: gamepadConnected } = useGamepadNav({
    enabled: gamepadEnabled,
    onBack: navigateBack,
    onOpenSearch: () => setShowSearch(true),
  });
  useEffect(() => {
    if (!gamepadEnabled) return;
    if (gamepadConnected && !gamepadToastedRef.current) {
      gamepadToastedRef.current = true;
      // showToast is defined further below in this component; effects only
      // run after the full render, so it's already initialized by then.
      showToast(i18n.t("app.toast.controllerConnected"));
    }
    if (!gamepadConnected) gamepadToastedRef.current = false;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [gamepadConnected, gamepadEnabled]);

  // ── Helpers ───────────────────────────────────────────────────────────────
  const toastTimerRef = useRef(null);
  const showToast = useCallback((msg) => {
    if (toastTimerRef.current) clearTimeout(toastTimerRef.current);
    setToast(msg);
    toastTimerRef.current = setTimeout(() => setToast(null), 2500);
  }, []);

  const getMediaType = useCallback(
    (item) => item.media_type || (item.first_air_date ? "tv" : "movie"),
    [],
  );

  const handleSelectResult = useCallback(
    (item) => {
      navigate(item.media_type === "tv" ? "tv" : "movie", item);
    },
    [navigate],
  );

  const handleOpenCategory = useCallback(
    (category) => {
      navigate("discover", category);
    },
    [navigate],
  );

  const handleSelectPerson = useCallback(
    (person) => {
      navigate("person", person);
    },
    [navigate],
  );

  const saveApiKey = useCallback((key) => {
    secureStorage.set("apikey", key);
    setApiKey(key);
  }, []);

  const changeApiKey = useCallback(() => {
    secureStorage.set("apikey", "");
    setApiKey(null);
    setApiKeyLoaded(true);
    setSkipped(false);
  }, []);

  // Ref so toggleSave never needs `saved` as a dep (avoids recreation on every save)
  const savedRef = useRef(saved);
  useEffect(() => {
    savedRef.current = saved;
  }, [saved]);

  const toggleSave = useCallback(
    (item) => {
      const mt = getMediaType(item);
      const id = `${mt}_${item.id}`;
      const currentSaved = savedRef.current;
      const isRemoving = !!currentSaved[id];
      const next = { ...currentSaved };

      if (isRemoving) {
        delete next[id];
        showToast(i18n.t("app.toast.removedFromWatchlist"));
        setSavedOrder((prev) => {
          const currentOrder = prev || Object.keys(currentSaved);
          const newOrder = currentOrder.filter((k) => k !== id);
          storage.set("savedOrder", newOrder);
          return newOrder;
        });
      } else {
        next[id] = {
          id: item.id,
          title: item.title || item.name,
          poster_path: item.poster_path,
          backdrop_path: item.backdrop_path || null,
          media_type: mt,
          vote_average: item.vote_average,
          genre_ids: item.genre_ids,
          genres: item.genres,
          year: (item.release_date || item.first_air_date || "").slice(0, 4),
          addedAt: Date.now(),
        };
        showToast(i18n.t("app.toast.addedToWatchlist"));
        setSavedOrder((prev) => {
          const currentOrder = prev || Object.keys(currentSaved);
          const newOrder = [...currentOrder, id];
          storage.set("savedOrder", newOrder);
          return newOrder;
        });
      }
      savedRef.current = next;
      setSaved(next);
      storage.set("saved", next);
    },
    [showToast, getMediaType],
  );

  const changeShortcut = useCallback((item, visible) => {
    const next = setShortcut(savedRef.current, item, visible);
    if (next === savedRef.current) return;
    savedRef.current = next;
    setSaved(next);
    storage.set("saved", next);
    showToast(i18n.t(visible ? "sidebar.restored" : "sidebar.hidden"));
  }, [showToast]);

  const isSaved = useCallback(
    (item) => {
      const id = `${getMediaType(item)}_${item.id}`;
      return !!saved[id];
    },
    [saved, getMediaType],
  );

  // ── Watch events ─────────────────────────────────────────────────────────
  const commitEvents = useCallback((updater) => {
    setEvents((previous) => {
      const next = updater(previous);
      if (next === previous) return previous;
      return persistEvents(next);
    });
  }, []);

  const addHistory = useCallback(
    (item) => {
      // "Disable watch history" hides rows from the History tab; the event is
      // still stored so watched flags and Continue Watching keep working.
      const historyEnabled = storage.get(STORAGE_KEYS.HISTORY_ENABLED);
      const enabled = !(historyEnabled === 0 || historyEnabled === false);
      const event = makeWatchEvent(item, {
        source: EVENT_SOURCE.PLAYED,
        watched: false,
        history: enabled,
      });
      if (!event) return;
      commitEvents((previous) => upsertWatchEvent(previous, event));
    },
    [commitEvents],
  );

  const saveProgress = useCallback((key, pct) => {
    // Functional update - without this, TVPage's setInterval keeps spreading
    // the progress object from when the interval was created, overwriting
    // saves from other episodes (classic stale closure bug).
    setProgress((prev) => {
      if (prev[key] === pct) return prev; // no change - skip write
      const next = { ...prev, [key]: pct };
      storage.set("progress", next);
      return next;
    });
    // Fresh progress brings a title back into Continue Watching.
    if (Number(pct) > 2) {
      const mediaKey = mediaKeyFromProgressKey(key);
      if (mediaKey) {
        setDismissed((prev) => {
          if (!prev[mediaKey]) return prev;
          const next = { ...prev };
          delete next[mediaKey];
          storage.set(STORAGE_KEYS.CONTINUE_DISMISSED, next);
          return next;
        });
      }
    }
  }, []); // no deps needed

  /**
   * Mark one key watched.
   * @param {string} key    progress key (`movie_12`, `tv_45_s1e2`)
   * @param {object} [item] metadata of the title; when omitted the record is
   *   rebuilt from the key and resolved by the Library against TMDB.
   * @param {{source?: string}} [opts] `auto` for end-of-playback marks
   */
  const markWatched = useCallback(
    (key, item = null, opts = {}) => {
      const source = opts.source || EVENT_SOURCE.MARKED;
      commitEvents((previous) => {
        // A series mark is not a play event or a synthetic episode in season 0.
        if (/^tv_\d+$/.test(key)) {
          const event = makeWatchEvent({ ...item, ...parseWatchedKey(key) }, {
            source, watched: true, history: false,
          });
          return upsertWatchEvent(previous, event);
        }
        const existing = previous.find((event) => eventKey(event) === key);
        if (existing) {
          const updated = item
            ? makeWatchEvent(
                {
                  ...item,
                  season: existing.season ?? item.season,
                  episode: existing.episode ?? item.episode,
                },
                { source, watched: true, at: Date.now(), history: existing.history },
              )
            : { ...existing, watched: true, source, at: Date.now() };
          return upsertWatchEvent(previous, updated);
        }
        const parsed = parseWatchedKey(key);
        const base = item
          ? { ...item, media_type: item.media_type || parsed?.media_type }
          : parsed
            ? { ...parsed, id: parsed.id }
            : null;
        const created = base
          ? makeWatchEvent(base, {
              source,
              watched: true,
              // Without metadata the row cannot be shown in History, so it is
              // kept as a watched-only record until the Library resolves it.
              history: Boolean(item),
            })
          : null;
        return created ? upsertWatchEvent(previous, created) : previous;
      });
      // A watched title has no resume position: drop the stale percentage so it
      // cannot reappear when the flag is removed again.
      storage.set("dlTime_" + key, null);
      setProgress((prev) => {
        if (!(key in prev)) return prev;
        const next = { ...prev };
        delete next[key];
        storage.set("progress", next);
        return next;
      });
    },
    [commitEvents],
  );

  const markUnwatched = useCallback(
    (key) => {
      commitEvents((previous) => setWatchedFlag(previous, key, false));
    },
    [commitEvents],
  );

  /** Clear every watched flag of a title (all seasons and episodes). */
  const unmarkWatchedGroup = useCallback(
    (group) => {
      const mediaKey = `${group.media_type}_${group.id}`;
      commitEvents((previous) =>
        previous.map((event) =>
          mediaKeyOf(event) === mediaKey ? { ...event, watched: false } : event,
        ),
      );
    },
    [commitEvents],
  );

  /** Remove a title from the library entirely (history rows and flags). */
  const removeHistoryGroup = useCallback(
    (group) => {
      const mediaKey = `${group.media_type}_${group.id}`;
      commitEvents((previous) => removeWatchEventsForTitle(previous, mediaKey));
    },
    [commitEvents],
  );

  /** Hide a title from every Home / Discover row. */
  const hideTitle = useCallback(
    (item) => {
      const mediaKey = mediaKeyOf(item);
      if (!mediaKey) return;
      setHiddenTitles((prev) => {
        if (prev[mediaKey]) return prev;
        const next = { ...prev, [mediaKey]: Date.now() };
        storage.set(STORAGE_KEYS.HIDDEN_TITLES, next);
        return next;
      });
      showToast(i18n.t("app.toast.hiddenFromHome"));
    },
    [showToast],
  );

  const unhideAllTitles = useCallback(() => {
    setHiddenTitles({});
    storage.remove(STORAGE_KEYS.HIDDEN_TITLES);
  }, []);

  /** Library → "Clear history": drops every watch event. */
  const clearHistory = useCallback(() => {
    commitEvents(() => []);
    showToast(i18n.t("app.toast.historyCleared"));
  }, [commitEvents, showToast]);

  /** Hide a title from Continue Watching without touching its history. */
  const dismissContinue = useCallback((item) => {
    const mediaKey = mediaKeyOf(item);
    if (!mediaKey) return;
    setDismissed((prev) => {
      if (prev[mediaKey]) return prev;
      const next = { ...prev, [mediaKey]: Date.now() };
      storage.set(STORAGE_KEYS.CONTINUE_DISMISSED, next);
      return next;
    });
    showToast(i18n.t("app.toast.removedFromContinueWatching"));
  }, [showToast]);

  // Memoized, avoids re-filtering on every download-progress event
  // Pre-compute progress keys for history items once; only re-runs when history changes.
  const historyWithKeys = useMemo(
    () =>
      history.map((h) => ({
          ...h,
          _pk:
            h.media_type === "movie"
              ? `movie_${h.id}`
              : h.season != null && h.episode != null
                ? `tv_${h.id}_s${h.season}e${h.episode}`
                : `tv_${h.id}`,
        })),
    [history],
  );

  // Season → episode counts for the series that can advance to a next episode:
  // only shows with watched episodes need a lookup, and the list is capped so a
  // large library does not trigger a request per series.
  const continueCandidates = useMemo(() => {
    const seen = new Set();
    const out = [];
    for (const row of historyWithKeys) {
      if (row.media_type !== "tv") continue;
      const showKey = `tv_${row.id}`;
      if (seen.has(showKey)) continue;
      seen.add(showKey);
      const hasWatchedEpisode = Object.keys(watched).some(
        (key) => key === showKey || key.startsWith(`${showKey}_s`),
      );
      if (!hasWatchedEpisode) continue;
      out.push({ id: row.id, media_type: "tv" });
      if (out.length >= 40) break;
    }
    return out;
  }, [historyWithKeys, watched]);
  const seasonCounts = useSeasonCounts(continueCandidates, apiKey);

  /**
   * Continue Watching: resume positions plus "Next Up" for series that still
   * have unwatched episodes (see utils/continueWatching.mjs for the rules).
   */
  const inProgress = useMemo(
    () =>
      buildContinueRows({
        history: historyWithKeys,
        progress,
        watched,
        dismissed,
        seasonCounts,
      }),
    [historyWithKeys, progress, watched, dismissed, seasonCounts],
  );

  // Titles the user already watched, used to keep rows and the hero fresh.
  const rowFilterSets = useMemo(
    () => ({
      watchedKeys: buildWatchedTitleKeys(watched),
      historyKeys: buildHistoryTitleKeys(history),
      hiddenKeys: new Set(Object.keys(hiddenTitles)),
    }),
    [watched, history, hiddenTitles],
  );

  /** Open a Continue Watching row: resume, or jump to the next episode. */
  const openContinue = useCallback(
    (item) => {
      const target = item?._next;
      if (!target) {
        handleSelectResult(item);
        return;
      }
      handleSelectResult({ ...item, season: target.season, episode: target.episode });
    },
    [handleSelectResult],
  );

  // A library sort must never override the order of dragged shortcuts.
  const manualList = useMemo(
    () => orderWithShortcuts(saved, savedOrder).map(key => saved[key]),
    [saved, savedOrder],
  );
  const savedList = useMemo(() => {
    const list = manualList;
    if (librarySort === "title")
      return [...list].sort((a, b) =>
        (a.title || "").localeCompare(b.title || ""),
      );
    if (librarySort === "rating") {
      // Cards show the IMDb rating, so sorting by TMDB's vote_average made the
      // order contradict what the user sees. IMDb (MDBList cache) wins, TMDB is
      // only the fallback.
      const ratingOf = (item) => {
        const cached = getCachedRatings(item.media_type, item.id);
        const imdb = Number(cached?.imdb?.value);
        return Number.isFinite(imdb) && imdb > 0
          ? imdb
          : Number(item.vote_average) || 0;
      };
      return [...list].sort((a, b) => ratingOf(b) - ratingOf(a));
    }
    if (librarySort === "year")
      return [...list].sort((a, b) =>
        (b.year || "").localeCompare(a.year || ""),
      );
    return list;
  }, [manualList, librarySort]);

  const shortcuts = useMemo(() => manualList.filter(item => !item.sidebarHidden), [manualList]);
  const handleReorderSaved = useCallback((visibleOrder) => {
    const newOrder = orderWithShortcuts(saved, savedOrder, visibleOrder);
    setSavedOrder(newOrder);
    storage.set("savedOrder", newOrder);
  }, [saved, savedOrder]);

  // Stable handler
  const handleGoToDownloads = useCallback(
    (id) => {
      setHighlightDownload(id || null);
      navigate("downloads");
    },
    [navigate],
  );

  if (!apiKeyLoaded) return null; // wait for secure storage to resolve
  if (!apiKey && !skipped)
    return <SetupScreen onSave={saveApiKey} onSkip={() => setSkipped(true)} />;

  const hasCustomTitlebar = platform === "win32" || platform === "linux";

  return (
    <ErrorBoundary>
      {hasCustomTitlebar && <WindowTitlebar />}
      <div>
        <Sidebar
          activePage={activePage}
          onNavigate={navigate}
          onDiscover={() =>
            navigate("discover", {
              kind: "discover",
              mediaType: "movie",
              title: t("discover.title"),
              filters: {},
            })
          }
          onSearch={() => setShowSearch(true)}
          savedList={shortcuts}
          onChangeShortcut={changeShortcut}
          activeDownloads={activeDownloadCount}
          onReorderSaved={handleReorderSaved}
          onRemoveSaved={toggleSave}
          canGoBack={navStack.length > 0}
          onBack={navigateBack}
          onShowShortcuts={() => setShowShortcuts(true)}
        />

        <div className="main" ref={mainRef}>
          {/* ── API key status banner ── */}
          {/* Suspense boundary: lazy page chunks are fetched on first visit */}
          {apiKeyStatus === "invalid_token" && (
            <div className="api-status-banner api-status-error">
              <span>⚠ {t("app.apiStatus.invalidToken")}</span>
              <button className="api-status-btn" onClick={changeApiKey}>
                {t("app.apiStatus.updateToken")}
              </button>
            </div>
          )}
          {apiKeyStatus === "unreachable" && (
            <div className="api-status-banner api-status-warn">
              <span>⚠ {t("app.apiStatus.unreachable")}</span>
              <button
                className="api-status-btn"
                onClick={() =>
                  setApiKeyStatus("checking") || window.location.reload()
                }
              >
                {t("app.apiStatus.retry")}
              </button>
            </div>
          )}
          {storageError && (
            <div className="api-status-banner api-status-error">
              <span>
                ⚠{" "}
                {t(
                  storageError.quota
                    ? "app.storage.quotaExceeded"
                    : "app.storage.writeFailed",
                  { key: storageError.key },
                )}
              </span>
              <button
                className="api-status-btn"
                onClick={() => setStorageError(null)}
              >
                {t("app.dismiss")}
              </button>
            </div>
          )}
          <Suspense
            fallback={
              <div
                style={{
                  color: "var(--text2)",
                  padding: 48,
                  textAlign: "center",
                  fontSize: 15,
                }}
              >
                {t("app.loading")}
              </div>
            }
          >
            {page === "home" && (
              <HomePage
                trending={trending}
                trendingTV={trendingTV}
                loading={loadingHome}
                onSelect={handleSelectResult}
                progress={progress}
                inProgress={inProgress}
                offline={offline}
                onRetry={retryHome}
                homeError={trendingError}
                watched={watched}
                onMarkWatched={markWatched}
                onMarkUnwatched={markUnwatched}
                onDismissContinue={dismissContinue}
                onOpenContinue={openContinue}
                onHideTitle={hideTitle}
                history={history}
                apiKey={apiKey}
                onOpenCategory={handleOpenCategory}
                rowFilterSets={rowFilterSets}
                hideWatchedMode={hideWatchedMode}
                onToggleSave={toggleSave}
                isSaved={isSaved}
              />
            )}
            {discoverCategory && (
              <DiscoverPage
                key={discoverKey}
                hidden={page !== "discover"}
                category={discoverCategory}
                progress={progress}
                apiKey={apiKey}
                onSelect={handleSelectResult}
                onBack={navigateBack}
                history={history}
                watched={watched}
                onMarkWatched={markWatched}
                onMarkUnwatched={markUnwatched}
                offline={offline}
                rowFilterSets={rowFilterSets}
                hideWatchedMode={hideWatchedMode}
                onHideTitle={hideTitle}
                onToggleSave={toggleSave}
                isSaved={isSaved}
              />
            )}
            {page === "movie" && selected && (
              <MoviePage
                key={`movie:${selected.id}`}
                item={selected}
                apiKey={apiKey}
                playerSettings={playerSettings}
                onSave={() => toggleSave(selected)}
                isSaved={isSaved(selected)}
                onHistory={addHistory}
                progress={progress}
                saveProgress={saveProgress}
                onBack={navigateBack}
                onSettings={(section) =>
                  navigate("settings", { section: section || null })
                }
                onDownloadStarted={handleDownloadStarted}
                onNotify={showToast}
                watched={watched}
                onMarkWatched={markWatched}
                onMarkUnwatched={markUnwatched}
                downloads={downloads}
                onGoToDownloads={handleGoToDownloads}
                onSelect={handleSelectResult}
                onOpenCategory={handleOpenCategory}
              />
            )}
            {page === "tv" && selected && (
              <TVPage
                key={`tv:${selected.id}:s${selected.season ?? ""}:e${selected.episode ?? ""}`}
                item={selected}
                apiKey={apiKey}
                playerSettings={playerSettings}
                onSave={() => toggleSave(selected)}
                isSaved={isSaved(selected)}
                onHistory={addHistory}
                progress={progress}
                saveProgress={saveProgress}
                onBack={navigateBack}
                onSettings={(section) =>
                  navigate("settings", { section: section || null })
                }
                onDownloadStarted={handleDownloadStarted}
                onNotify={showToast}
                watched={watched}
                onMarkWatched={markWatched}
                onMarkUnwatched={markUnwatched}
                downloads={downloads}
                onGoToDownloads={handleGoToDownloads}
                onEpisodeChange={setWatchingEpisode}
                onSelect={handleSelectResult}
                onOpenCategory={handleOpenCategory}
              />
            )}
            {page === "iptv" && (
              <ErrorBoundary>
                <IPTVPage />
              </ErrorBoundary>
            )}
            {page === "history" && (
              <LibraryPage
                apiKey={apiKey}
                history={history}
                inProgress={inProgress}
                saved={savedList}
                onChangeShortcut={changeShortcut}
                onToggleSave={toggleSave}
                progress={progress}
                onSelect={handleSelectResult}
                onOpenContinue={openContinue}
                onClearHistory={clearHistory}
                watched={watched}
                onMarkWatched={markWatched}
                onMarkUnwatched={markUnwatched}
                onRemoveHistoryGroup={removeHistoryGroup}
                onDismissContinue={dismissContinue}
                watchedItems={watchedItems}
                onUnmarkWatchedGroup={unmarkWatchedGroup}
                onBrowse={() => navigate("home")}
              />
            )}
            {page === "person" && selected && (
              <PersonPage
                key={`person:${selected.id}`}
                person={selected}
                onMarkWatched={markWatched}
                onMarkUnwatched={markUnwatched}
                apiKey={apiKey}
                onSelect={handleSelectResult}
                onBack={navigateBack}
                watched={watched}
                rowFilterSets={rowFilterSets}
                hideWatchedMode={hideWatchedMode}
              />
            )}
            {page === "settings" && (              <SettingsPage
                apiKey={apiKey}
                onChangeApiKey={changeApiKey}
                initialSection={selected?.section}
              />
            )}
            {page === "downloads" && capabilities.downloads && (
              <DownloadsPage
                downloads={downloads}
                apiKey={apiKey}
                onDeleteDownload={handleDeleteDownload}
                onHistory={addHistory}
                onSaveProgress={saveProgress}
                progress={progress}
                watched={watched}
                onMarkWatched={markWatched}
                onMarkUnwatched={markUnwatched}
                highlightId={highlightDownload}
                onClearHighlight={() => setHighlightDownload(null)}
                onSelect={handleSelectResult}
                searchOpen={dlSearchOpen}
                onSearchClose={() => setDlSearchOpen(false)}
                onSettings={(section) =>
                  navigate("settings", { section: section || null })
                }
                onUpdateDownload={(id, updates) =>
                  setDownloads((prev) =>
                    prev.map((d) => (d.id === id ? { ...d, ...updates } : d)),
                  )
                }
              />
            )}
          </Suspense>
        </div>

        {showSearch && (
          <SearchModal
            apiKey={apiKey}
            onSelect={handleSelectResult}
            onSelectPerson={handleSelectPerson}
            onClose={() => setShowSearch(false)}
            offline={offline}
            rowFilterSets={rowFilterSets}
            hideWatchedMode={hideWatchedMode}
          />
        )}
        {updateBanner && (
          <div
            style={{
              position: "fixed",
              top: hasCustomTitlebar ? 32 : 0,
              left: 0,
              right: 0,
              zIndex: 9999,
              background: "color-mix(in srgb, var(--red) 92%, transparent)",
              backdropFilter: "blur(8px)",
              display: "flex",
              alignItems: "center",
              justifyContent: "center",
              gap: 16,
              padding: "10px 24px",
              boxShadow: "0 2px 16px rgba(0,0,0,0.4)",
              fontSize: 14,
              fontWeight: 500,
              color: "#fff",
            }}
          >
            <span>
              🎉 {t("app.updateBanner.available", { version: updateBanner.latest })}
            </span>
            <button
              onClick={() => setShowUpdateModal(true)}
              style={{
                color: "#fff",
                fontWeight: 700,
                background: "rgba(255,255,255,0.18)",
                border: "1px solid rgba(255,255,255,0.4)",
                borderRadius: 6,
                padding: "4px 12px",
                fontSize: 13,
                cursor: "pointer",
              }}
            >
              {t("app.updateBanner.install")}
            </button>
            <button
              onClick={() => setUpdateBanner(null)}
              style={{
                background: "transparent",
                border: "none",
                color: "rgba(255,255,255,0.7)",
                cursor: "pointer",
                fontSize: 18,
                lineHeight: 1,
                padding: "0 4px",
              }}
              aria-label={t("app.dismiss")}
            >
              ×
            </button>
          </div>
        )}
        {showUpdateModal && updateBanner && (
          <UpdateModal
            updateInfo={updateBanner}
            activeDownloads={activeDownloadCount}
            onClose={() => setShowUpdateModal(false)}
          />
        )}
        {toast && <div className="toast">{toast}</div>}

        {/* ── Episode check status pill / result card ── */}
        {episodeCheckStatus && (
          <div
            style={{
              position: "fixed",
              bottom: 24,
              left: "calc(var(--sidebar) + 24px)",
              zIndex: 500,
              background: "var(--surface2)",
              border: "1px solid var(--border)",
              borderRadius: "var(--radius)",
              boxShadow: "0 8px 24px rgba(0,0,0,0.5)",
              animation: "slideUp 0.3s ease",
              minWidth: 260,
              maxWidth: 400,
            }}
          >
            {episodeCheckStatus === "checking" && (
              <div
                style={{
                  display: "flex",
                  alignItems: "center",
                  gap: 10,
                  padding: "12px 18px",
                  fontSize: 14,
                  color: "var(--text2)",
                }}
              >
                <span
                  style={{
                    display: "inline-block",
                    width: 14,
                    height: 14,
                    border: "2px solid var(--text3)",
                    borderTopColor: "var(--red)",
                    borderRadius: "50%",
                    animation: "spin 0.7s linear infinite",
                    flexShrink: 0,
                  }}
                />
                {t("app.episodeCheck.checking")}
              </div>
            )}

            {episodeCheckStatus === "none" && (
              <div
                style={{
                  display: "flex",
                  alignItems: "center",
                  gap: 10,
                  padding: "12px 18px",
                  fontSize: 14,
                  color: "var(--text3)",
                }}
              >
                <span style={{ fontSize: 16 }}>✓</span>
                {t("app.episodeCheck.none")}
              </div>
            )}

            {episodeCheckStatus?.entries && (
              <div style={{ padding: "14px 18px" }}>
                <div
                  style={{
                    display: "flex",
                    alignItems: "center",
                    justifyContent: "space-between",
                    marginBottom: 10,
                  }}
                >
                  <div
                    style={{
                      fontSize: 13,
                      fontWeight: 700,
                      color: "var(--text)",
                      display: "flex",
                      alignItems: "center",
                      gap: 7,
                    }}
                  >
                    <span style={{ color: "var(--red)", fontSize: 15 }}>
                      🎬
                    </span>
                    {t("app.episodeCheck.available", {
                      count: episodeCheckStatus.entries.length,
                    })}
                  </div>
                  <button
                    onClick={() => {
                      clearTimeout(episodeDismissTimerRef.current);
                      setEpisodeCheckStatus(null);
                    }}
                    style={{
                      background: "none",
                      border: "none",
                      color: "var(--text3)",
                      cursor: "pointer",
                      fontSize: 18,
                      lineHeight: 1,
                      padding: "0 2px",
                    }}
                    aria-label={t("app.dismiss")}
                  >
                    ×
                  </button>
                </div>
                <ul
                  style={{
                    margin: 0,
                    padding: 0,
                    listStyle: "none",
                    display: "flex",
                    flexDirection: "column",
                    gap: 4,
                  }}
                >
                  {episodeCheckStatus.entries.slice(0, 5).map((entry) => (
                    <li
                      key={entry.id}
                      className="episode-check-item"
                      onClick={() => {
                        clearTimeout(episodeDismissTimerRef.current);
                        navigate("tv", {
                          ...entry.seriesItem,
                          season: entry.season ?? 1,
                        });
                        setEpisodeCheckStatus(null);
                      }}
                      style={{
                        fontSize: 13,
                        color: "var(--text2)",
                        padding: "5px 0",
                        paddingBottom: 7,
                        borderBottom: "1px solid var(--border)",
                        cursor: "pointer",
                        display: "flex",
                        justifyContent: "space-between",
                        alignItems: "center",
                        gap: 8,
                        borderRadius: 4,
                        transition: "color 0.15s",
                      }}
                    >
                      <span
                        style={{
                          flex: 1,
                          minWidth: 0,
                          overflow: "hidden",
                          textOverflow: "ellipsis",
                          whiteSpace: "nowrap",
                        }}
                      >
                        {entry.title}
                      </span>
                      {entry.season != null && (
                        <span
                          style={{
                            fontSize: 11,
                            color: "var(--text3)",
                            background: "var(--surface3)",
                            borderRadius: 4,
                            padding: "1px 6px",
                            flexShrink: 0,
                          }}
                        >
                          {t("app.episodeCheck.season", {
                            number: entry.season,
                          })}
                        </span>
                      )}
                    </li>
                  ))}
                  {episodeCheckStatus.entries.length > 5 && (
                    <li
                      style={{
                        fontSize: 12,
                        color: "var(--text3)",
                        paddingTop: 2,
                      }}
                    >
                      {t("app.episodeCheck.more", {
                        count: episodeCheckStatus.entries.length - 5,
                      })}
                    </li>
                  )}
                </ul>
              </div>
            )}
          </div>
        )}
        {closeConfirm && (
          <CloseConfirmModal
            count={closeConfirm.count}
            onConfirm={() => {
              setCloseConfirm(null);
              window.electron.respondClose(true);
            }}
            onCancel={() => {
              setCloseConfirm(null);
              window.electron.respondClose(false);
            }}
          />
        )}
        {showShortcuts && (
          <KeyboardShortcutsModal onClose={() => setShowShortcuts(false)} />
        )}
      </div>
    </ErrorBoundary>
  );
}
