import { useState, useEffect, useRef, useCallback, useMemo, memo } from "react";
import { useTranslation } from "react-i18next";
import i18n from "../i18n";
import { rangeFill } from "../utils/visualControls.mjs";
import {
  ArrowDownIcon,
  DownloadIcon,
  PauseIcon,
  SearchIcon,
  TrashIcon,
  FolderIcon,
  PlayIcon,
  FilmIcon,
  WatchedIcon,
  SubtitlesIcon,
} from "../components/Icons";
import { storage, isElectron, STORAGE_KEYS } from "../utils/storage";
import SubtitleDownloaderModal from "../components/SubtitleDownloaderModal";
import SeasonQueue from "../components/SeasonQueue";
import SeriesCards from "../components/SeriesCards";
import SeriesPage from "../components/SeriesPage";
import {
  fileExtension,
  groupSeries,
  parseSize,
  truncatePath,
} from "../utils/downloadSeries.mjs";
import { imgUrl, tmdbFetch } from "../utils/api";

/** The tile of a file in the list: what it is, not whose it is. */
const FileTile = memo(function FileTile({ filePath }) {
  return (
    <div className="dl-file-tile">{fileExtension(filePath) || "—"}</div>
  );
});

const STATUS_CLASS = {
  downloading: "dl-status--downloading",
  completed: "dl-status--completed",
  error: "dl-status--error",
  interrupted: "dl-status--interrupted",
};

const STATUS_LABEL_KEY = {
  downloading: "downloads.status.downloading",
  completed: "downloads.status.completed",
  error: "downloads.status.error",
  interrupted: "downloads.status.interrupted",
};

function timeAgo(ts) {
  if (!ts) return "";
  const sec = Math.floor((Date.now() - ts) / 1000);
  if (sec < 60) return i18n.t("downloads.timeAgo.justNow");
  if (sec < 3600)
    return i18n.t("downloads.timeAgo.minutes", { n: Math.floor(sec / 60) });
  if (sec < 86400)
    return i18n.t("downloads.timeAgo.hours", { n: Math.floor(sec / 3600) });
  return i18n.t("downloads.timeAgo.days", { n: Math.floor(sec / 86400) });
}

const Poster = memo(function Poster({ posterPath, size = 48 }) {
  const [errored, setErrored] = useState(false);
  const style = { width: size, height: size * 1.5 };
  if (posterPath && !errored) {
    return (
      <img
        src={imgUrl(posterPath, "w154")}
        alt=""
        onError={() => setErrored(true)}
        className="dl-poster"
        style={style}
      />
    );
  }
  return (
    <div className="dl-poster dl-poster--fallback" style={style}>
      <FilmIcon />
    </div>
  );
});

const pad2 = (value) => String(value).padStart(2, "0");

/** The folder of a path, without the file: "Movies" or "The Long Night/Season 02". */
function folderOf(value) {
  const parts = String(value || "").split("/");
  parts.pop();
  return parts.join("/");
}

/** A path as the folder it sits in, when it sits in the one being scanned. */
function relativePath(filePath, root) {
  const value = String(filePath || "");
  const base = String(root || "").replace(/\/+$/, "");
  if (!base || !value.startsWith(`${base}/`)) return value;
  return value.slice(base.length + 1);
}

/**
 * The names of the episodes that are still coming, so an active download
 * reads as an episode and not as a file name.
 */
function useEpisodeTitles(downloads, apiKey) {
  const [titles, setTitles] = useState({});
  const wanted = downloads
    .filter(
      (item) =>
        item.mediaType === "tv" &&
        item.tmdbId &&
        item.season != null &&
        item.status !== "completed",
    )
    .map((item) => `${item.tmdbId}:${item.season}`);
  const key = [...new Set(wanted)].sort().join("|");

  useEffect(() => {
    if (!apiKey || !key) return undefined;
    let cancelled = false;
    (async () => {
      const next = {};
      for (const pair of key.split("|")) {
        const [tmdbId, season] = pair.split(":");
        try {
          const data = await tmdbFetch(`/tv/${tmdbId}/season/${season}`, apiKey);
          for (const episode of data?.episodes || []) {
            next[`${tmdbId}:${season}:${episode.episode_number}`] =
              episode.name || "";
          }
        } catch {
          // The code alone is enough when the name cannot be read.
        }
      }
      if (!cancelled) setTitles((current) => ({ ...current, ...next }));
    })();
    return () => {
      cancelled = true;
    };
  }, [apiKey, key]);

  return titles;
}

const SORT_OPTIONS = [
  { value: "date", labelKey: "downloads.sort.date" },
  { value: "name", labelKey: "downloads.sort.name" },
  { value: "size", labelKey: "downloads.sort.size" },
  { value: "type", labelKey: "downloads.sort.type" },
];

export default function DownloadsPage({
  downloads,
  apiKey,
  onDeleteDownload,
  onHistory,
  onSaveProgress,
  progress,
  watched,
  onMarkWatched,
  onMarkUnwatched,
  highlightId,
  onClearHighlight,
  onSelect,
  onUpdateDownload,
  onSettings,
  searchOpen: searchOpenProp = false,
  onSearchClose,
}) {
  const { t } = useTranslation();
  const [fileExistsCache, setFileExistsCache] = useState({});
  const [localFiles, setLocalFiles] = useState(
    () => storage.get("localFiles") || [],
  );
  const [scanning, setScanning] = useState(false);
  const [scanFolder, setScanFolder] = useState(
    () => storage.get("downloadPath") || "",
  );
  const highlightRef = useRef(null);
  const [subtitleModalDl, setSubtitleModalDl] = useState(null);
  // The series whose page is open, or null for the list of everything.
  const [openSeriesKey, setOpenSeriesKey] = useState(null);

  const seriesList = useMemo(() => groupSeries(downloads), [downloads]);
  const openSeries =
    seriesList.find((item) => item.key === openSeriesKey) || null;
  const episodeCount = seriesList.reduce(
    (sum, item) => sum + item.onDiskCount,
    0,
  );

  // A series whose last episode was removed goes back to the list.
  useEffect(() => {
    if (openSeriesKey && !openSeries) setOpenSeriesKey(null);
  }, [openSeriesKey, openSeries]);

  // ── Toolbar state ─────────────────────────────────────────────
  const [showUntracked, setShowUntracked] = useState(
    () => storage.get(STORAGE_KEYS.DL_SHOW_UNTRACKED) ?? true,
  );
  const [sortBy, setSortBy] = useState(
    () => storage.get(STORAGE_KEYS.DL_SORT_BY) ?? "date",
  );
  const [sortDir, setSortDir] = useState(
    () => storage.get(STORAGE_KEYS.DL_SORT_DIR) ?? "desc",
  );
  const [searchOpen, setSearchOpen] = useState(false);
  const [searchQuery, setSearchQuery] = useState("");
  const searchInputRef = useRef(null);

  // Persist whenever values change
  useEffect(() => {
    storage.set(STORAGE_KEYS.DL_SORT_BY, sortBy);
  }, [sortBy]);
  useEffect(() => {
    storage.set(STORAGE_KEYS.DL_SORT_DIR, sortDir);
  }, [sortDir]);
  useEffect(() => {
    storage.set(STORAGE_KEYS.DL_SHOW_UNTRACKED, showUntracked);
  }, [showUntracked]);

  // Sync externally-triggered open (Ctrl+K from App.jsx)
  useEffect(() => {
    if (searchOpenProp) {
      setSearchOpen(true);
      onSearchClose?.();
    }
  }, [searchOpenProp]);

  // Escape closes search
  useEffect(() => {
    const handler = (e) => {
      if (e.key === "Escape") {
        setSearchOpen(false);
        setSearchQuery("");
      }
    };
    window.addEventListener("keydown", handler);
    return () => window.removeEventListener("keydown", handler);
  }, []);

  useEffect(() => {
    if (searchOpen) setTimeout(() => searchInputRef.current?.focus(), 50);
  }, [searchOpen]);

  // ── Stable derived lists ──────────────────────────────────────
  const active = useMemo(
    () => downloads.filter((d) => d.status === "downloading" || d.status === "paused"),
    [downloads],
  );
  const downloadingCount = useMemo(
    () => downloads.filter((d) => d.status === "downloading").length,
    [downloads],
  );
  const pausedCount = useMemo(
    () => downloads.filter((d) => d.status === "paused").length,
    [downloads],
  );
  const episodeTitles = useEpisodeTitles(downloads, apiKey);

  const finished = useMemo(
    () =>
      downloads
        // A series episode is shown by its series card, not in the flat list.
        .filter(
          (d) =>
            d.status !== "downloading" &&
            d.status !== "paused" &&
            !(d.mediaType === "tv" && d.season != null),
        )
        .sort((a, b) => (b.completedAt || 0) - (a.completedAt || 0)),
    [downloads],
  );

  const localFileItems = useMemo(
    () =>
      localFiles.map((f) => ({
        id: f.filePath,
        name: f.name,
        filePath: f.filePath,
        size: f.size,
        status: "local",
        isLocalOnly: true,
      })),
    [localFiles],
  );

  const allLocalItemsRaw = useMemo(() => {
    const finishedVisible = finished.filter(
      (d) => fileExistsCache[d.id] !== false,
    );
    const finishedPaths = new Set(finished.map((d) => d.filePath));
    const extraLocal = localFileItems.filter(
      (lf) => !finishedPaths.has(lf.filePath),
    );
    return [...finishedVisible, ...extraLocal];
  }, [finished, localFileItems, fileExistsCache]);

  const untrackedCount = useMemo(
    () => allLocalItemsRaw.filter((d) => d.isLocalOnly).length,
    [allLocalItemsRaw],
  );

  const allLocalItems = useMemo(() => {
    // 1. Untracked filter
    const step1 = showUntracked
      ? allLocalItemsRaw
      : allLocalItemsRaw.filter((d) => !d.isLocalOnly);

    // 2. Search filter
    const q = searchQuery.trim().toLowerCase();
    const step2 = q
      ? step1.filter((d) => (d.name || "").toLowerCase().includes(q))
      : step1;

    // 3. Sort (spread once here, not in render)
    return [...step2].sort((a, b) => {
      let cmp = 0;
      if (sortBy === "date") cmp = (a.completedAt || 0) - (b.completedAt || 0);
      if (sortBy === "name") cmp = (a.name || "").localeCompare(b.name || "");
      if (sortBy === "size") cmp = parseSize(a.size) - parseSize(b.size);
      if (sortBy === "type")
        cmp = (a.mediaType || "local").localeCompare(b.mediaType || "local");
      return sortDir === "desc" ? -cmp : cmp;
    });
  }, [allLocalItemsRaw, showUntracked, searchQuery, sortBy, sortDir]);

  const q = searchQuery.trim().toLowerCase();
  const searchResultCount = q ? allLocalItems.length : null;

  useEffect(() => {
    if (!highlightId || !highlightRef.current) return;
    const el = highlightRef.current;
    const tScroll = setTimeout(
      () => el.scrollIntoView({ behavior: "smooth", block: "center" }),
      150,
    );
    const t = setTimeout(() => onClearHighlight?.(), 3000);
    return () => {
      clearTimeout(tScroll);
      clearTimeout(t);
    };
  }, [highlightId]);

  useEffect(() => {
    if (!isElectron) return;
    let mounted = true;
    finished.forEach((d) => {
      if (
        d.filePath &&
        d.status === "completed" &&
        fileExistsCache[d.id] === undefined
      ) {
        window.electron.fileExists(d.filePath).then((exists) => {
          if (!mounted) return;
          setFileExistsCache((prev) => ({ ...prev, [d.id]: exists }));
          // Auto-remove from registry if video file was deleted externally
          if (!exists) {
            window.electron.deleteDownload({ id: d.id, filePath: null });
            onDeleteDownload(d.id);
          }
        });
      }

      // Prune subtitle paths that were deleted externally from the filesystem
      if (
        d.status === "completed" &&
        d.subtitlePaths?.length > 0 &&
        window.electron.pruneSubtitlePaths
      ) {
        window.electron.pruneSubtitlePaths(d.id).then((res) => {
          if (!mounted) return;
          if (res?.ok && res.subtitlePaths.length !== d.subtitlePaths.length) {
            onUpdateDownload?.(d.id, { subtitlePaths: res.subtitlePaths });
          }
        });
      }
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
    return () => {
      mounted = false;
    };
  }, [finished, onDeleteDownload, onUpdateDownload]);

  const handleScanFolder = useCallback(async () => {
    if (!isElectron || !scanFolder) return;
    setScanning(true);
    try {
      const files = await window.electron.scanDirectory(scanFolder);
      const knownPaths = new Set(
        downloads.map((d) => d.filePath).filter(Boolean),
      );
      const unique = (files || []).filter((f) => !knownPaths.has(f.filePath));
      setLocalFiles(unique);
      storage.set("localFiles", unique);

      // Re-check subtitle files for all completed downloads
      if (window.electron.pruneSubtitlePaths) {
        for (const d of finished) {
          if (d.subtitlePaths?.length > 0) {
            const res = await window.electron.pruneSubtitlePaths(d.id);
            if (
              res?.ok &&
              res.subtitlePaths.length !== d.subtitlePaths.length
            ) {
              onUpdateDownload?.(d.id, { subtitlePaths: res.subtitlePaths });
            }
          }
        }
      }
    } finally {
      setScanning(false);
    }
  }, [scanFolder, downloads, finished, onUpdateDownload]);

  const handleDelete = useCallback(
    async (dl) => {
      if (
        !confirm(
          dl.filePath
            ? t("downloads.deleteConfirmWithFile", { name: dl.name })
            : t("downloads.deleteConfirm", { name: dl.name }),
        )
      )
        return;
      await window.electron.deleteDownload({
        id: dl.id,
        filePath: dl.filePath,
      });
      // Clean up persisted duration
      if (dl.id) storage.set(DURATION_PREFIX + dl.id, null);
      // Clean up persisted progress time
      const watchedKey =
        dl.mediaType === "movie"
          ? `movie_${dl.tmdbId || dl.mediaId}`
          : dl.mediaType === "tv" && dl.tmdbId && dl.season && dl.episode
            ? `tv_${dl.tmdbId}_s${dl.season}e${dl.episode}`
            : null;
      if (watchedKey) storage.set(PROGRESS_TIME_PREFIX + watchedKey, null);
      onDeleteDownload(dl.id);
    },
    [onDeleteDownload, t],
  );

  return (
    <div className="fade-in">
      {subtitleModalDl && (
        <SubtitleDownloaderModal
          dl={subtitleModalDl}
          onClose={() => setSubtitleModalDl(null)}
          onOpenSettings={onSettings}
          onSubtitlesSaved={(newPaths) => {
            const existing = subtitleModalDl.subtitlePaths || [];
            const existingIds = new Set(
              existing.map((e) => e.file_id).filter(Boolean),
            );
            const existingLangsSet = new Set(existing.map((e) => e.lang));
            const updated = [
              ...existing,
              ...newPaths.filter((np) =>
                np.file_id
                  ? !existingIds.has(np.file_id)
                  : !existingLangsSet.has(np.lang),
              ),
            ];
            onUpdateDownload?.(subtitleModalDl.id, { subtitlePaths: updated });
            // Keep modal open with updated list so user can manage / delete subs
            setSubtitleModalDl((prev) =>
              prev ? { ...prev, subtitlePaths: updated } : null,
            );
          }}
          onSubtitleDeleted={(deletedPath) => {
            const updated = (subtitleModalDl.subtitlePaths || []).filter(
              (sp) => sp.path !== deletedPath,
            );
            onUpdateDownload?.(subtitleModalDl.id, { subtitlePaths: updated });
            // Keep the modal open with the updated list
            setSubtitleModalDl((prev) =>
              prev ? { ...prev, subtitlePaths: updated } : null,
            );
          }}
        />
      )}
      {openSeries ? (
        <SeriesPage
          series={openSeries}
          apiKey={apiKey}
          downloadPath={storage.get("downloadPath") || scanFolder}
          onBack={() => setOpenSeriesKey(null)}
          onOpenSubtitles={(entry) => setSubtitleModalDl(entry)}
          onDelete={handleDelete}
        />
      ) : (
        <div className="dl-page">
        <div className="dl-page__title">{t("downloads.title")}</div>
        <div className="dl-page__subtitle">
          {(downloadingCount > 0 || pausedCount > 0) && (
            <span className="dl-page__states">
              {downloadingCount > 0 && (
                <span className="dl-page__state">
                  <span className="dl-page__state-dot dl-page__state-dot--live" />
                  {t("downloads.subtitleDownloading", { count: downloadingCount })}
                </span>
              )}
              {pausedCount > 0 && (
                <span className="dl-page__state">
                  <span className="dl-page__state-dot dl-page__state-dot--paused" />
                  {t("downloads.subtitlePaused", { count: pausedCount })}
                </span>
              )}
            </span>
          )}
          <span className="dl-page__counts">
            {[
              t("downloads.subtitleEpisodes", { count: episodeCount }),
              t("downloads.subtitleSeries", { count: seriesList.length }),
              t("downloads.subtitleFiles", { count: allLocalItemsRaw.length }),
            ].join(" · ")}
          </span>
        </div>

        {/* ── Ctrl+K Search bar ─────────────────────────────────────────────── */}
        {searchOpen && (
          <div className="dl-search-bar">
            <svg
              width="14"
              height="14"
              viewBox="0 0 24 24"
              fill="none"
              stroke="var(--text3)"
              strokeWidth="2"
              strokeLinecap="round"
              strokeLinejoin="round"
              style={{ flexShrink: 0 }}
            >
              <circle cx="11" cy="11" r="8" />
              <line x1="21" y1="21" x2="16.65" y2="16.65" />
            </svg>
            <input
              ref={searchInputRef}
              className="dl-search-bar__input"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder={t("downloads.filterPlaceholder")}
            />
            {q && (
              <span className="dl-search-bar__count">
                {searchResultCount === 0
                  ? t("downloads.noResults")
                  : t("downloads.resultCount", { count: searchResultCount })}
              </span>
            )}
            <button
              className="dl-search-bar__close"
              onClick={() => {
                setSearchOpen(false);
                setSearchQuery("");
              }}
              title={t("downloads.closeEsc")}
            >
              ✕
            </button>
          </div>
        )}

        {/* ── Toolbar ───────────────────────────────────────────────────────── */}
        <div className="dl-toolbar">
          {/* Left: sort controls */}
          <div className="dl-toolbar__group">
            <span className="dl-toolbar__label">{t("downloads.sortBy")}</span>
            <div className="dl-toolbar__sort-btns">
              {SORT_OPTIONS.map(({ value, labelKey }) => (
                <button
                  key={value}
                  className={`dl-toolbar__sort-btn${sortBy === value ? " dl-toolbar__sort-btn--active" : ""}`}
                  onClick={() => setSortBy(value)}
                >
                  {t(labelKey)}
                </button>
              ))}
              <span className="dl-toolbar__label dl-toolbar__label--order">
                {t("downloads.order")}
              </span>
              <button
                className="dl-toolbar__dir-btn"
                onClick={() => setSortDir((d) => (d === "desc" ? "asc" : "desc"))}
                title={
                  sortDir === "desc"
                    ? t("downloads.descending")
                    : t("downloads.ascending")
                }
              >
                <span
                  className={`dl-toolbar__dir-arrow${sortDir === "asc" ? " dl-toolbar__dir-arrow--up" : ""}`}
                >
                  <ArrowDownIcon size={13} />
                </span>
                <span className="dl-toolbar__dir-label">
                  {sortDir === "desc"
                    ? t("downloads.descending")
                    : t("downloads.ascending")}
                </span>
              </button>
            </div>
          </div>

          {/* Right: untracked toggle + search shortcut hint */}
          <div className="dl-toolbar__group">
            <button
              className={`dl-toolbar__toggle${showUntracked ? " dl-toolbar__toggle--on" : ""}`}
              onClick={() => setShowUntracked((v) => !v)}
              aria-pressed={showUntracked}
              title={
                showUntracked
                  ? t("downloads.hideUntracked")
                  : t("downloads.showUntracked")
              }
            >
              <span
                className={`dl-toolbar__check${showUntracked ? " dl-toolbar__check--on" : ""}`}
                aria-hidden="true"
              >
                {showUntracked && (
                  <svg
                    width="10"
                    height="10"
                    viewBox="0 0 24 24"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="3.5"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                  >
                    <polyline points="20 6 9 17 4 12" />
                  </svg>
                )}
              </span>
              {t("downloads.untrackedFiles")}
              {untrackedCount > 0 ? ` (${untrackedCount})` : ""}
            </button>
            {!searchOpen && (
              <button
                className="dl-toolbar__search-hint"
                onClick={() => setSearchOpen(true)}
                title={t("downloads.searchShortcut")}
              >
                <svg
                  width="13"
                  height="13"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="2"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                >
                  <circle cx="11" cy="11" r="8" />
                  <line x1="21" y1="21" x2="16.65" y2="16.65" />
                </svg>
                <span className="dl-toolbar__search-hint-label">
                  {t("downloads.filterPlaceholder")}
                </span>
                <span className="dl-toolbar__search-hint-key">Ctrl+K</span>
              </button>
            )}
          </div>
        </div>

        {active.length > 0 && (
          <div className="dl-page__section">
            <div className="settings-section-title dl-section-title">
              {t("downloads.active")}
              <span className="library-tab__count">{active.length}</span>
            </div>
            <div className="dl-page__list">
              {active.map((dl) => (
                <ActiveCard
                  key={dl.id}
                  dl={dl}
                  title={
                    episodeTitles[`${dl.tmdbId}:${dl.season}:${dl.episode}`] || ""
                  }
                  onDelete={() => handleDelete(dl)}
                  onPause={() => window.electron.pauseDownload({ id: dl.id })}
                  onResume={() => window.electron.resumeDownload({ id: dl.id })}
                  onSelect={
                    dl.tmdbId && dl.mediaType
                      ? () =>
                          onSelect?.({
                            id: dl.tmdbId,
                            media_type: dl.mediaType,
                            title: dl.mediaType === "movie" ? dl.name : undefined,
                            name: dl.mediaType === "tv" ? dl.name : undefined,
                            poster_path: dl.posterPath || null,
                            season:
                              dl.mediaType === "tv" && dl.season != null
                                ? Number(dl.season)
                                : undefined,
                          })
                      : null
                  }
                />
              ))}
            </div>
          </div>
        )}

        <SeasonQueue />

        <SeriesCards
            downloads={downloads}
            apiKey={apiKey}
            onOpen={setOpenSeriesKey}
          />

        <div className="dl-page__section">
          <div className="dl-page__local-header">
            <div className="settings-section-title dl-section-title--inline">
              {t("downloads.localFiles")}
              <span className="library-tab__count">{allLocalItems.length}</span>
            </div>
            <div className="dl-page__scan-controls">
              {isElectron && (
                <>
                  <label className="dl-page__scan-field">
                    <FolderIcon />
                    <input
                      className="dl-page__scan-input"
                      placeholder={t("downloads.folderToScan")}
                      value={scanFolder}
                      onChange={(e) => setScanFolder(e.target.value)}
                    />
                  </label>
                  <button
                    className="btn btn-secondary btn--sm"
                    onClick={async () => {
                      const folder = await window.electron.pickFolder();
                      if (folder) {
                        setScanFolder(folder);
                        storage.set("downloadPath", folder);
                      }
                    }}
                  >
                    <FolderIcon /> {t("downloads.browse")}
                  </button>
                  <button
                    className="btn btn-ghost btn--sm"
                    onClick={handleScanFolder}
                    disabled={scanning || !scanFolder}
                  >
                    <SearchIcon size={13} />{" "}
                    {scanning ? t("downloads.scanning") : t("downloads.scan")}
                  </button>
                </>
              )}
            </div>
          </div>

          {allLocalItems.length > 0 ? (
            <div className="dl-page__local-list">
              {allLocalItems.map((dl) => {
                const isHighlighted = dl.id === highlightId;
                const watchedKey =
                  dl.mediaType === "movie"
                    ? `movie_${dl.tmdbId || dl.mediaId}`
                    : dl.mediaType === "tv" &&
                        dl.tmdbId &&
                        dl.season &&
                        dl.episode
                      ? `tv_${dl.tmdbId}_s${dl.season}e${dl.episode}`
                      : null;
                return (
                  <LocalFileCard
                    key={dl.id}
                    dl={dl}
                    fileExists={dl.isLocalOnly ? true : fileExistsCache[dl.id]}
                    onWatch={(subtitlePaths) =>
                      subtitlePaths?.length > 0
                        ? window.electron.openPathAtTime(
                            dl.filePath,
                            0,
                            subtitlePaths,
                          )
                        : window.electron.openPath(dl.filePath)
                    }
                    onHistory={onHistory}
                    onShowFolder={() =>
                      window.electron?.showInFolder(dl.filePath)
                    }
                    onDelete={
                      dl.isLocalOnly
                        ? () =>
                            setLocalFiles((current) => {
                              const next = current.filter(
                                (file) => file.filePath !== dl.filePath,
                              );
                              storage.set("localFiles", next);
                              return next;
                            })
                        : () => handleDelete(dl)
                    }
                    onDeleteTitle={
                      dl.isLocalOnly
                        ? t("downloads.removeFromList")
                        : t("downloads.delete")
                    }
                    root={scanFolder}
                    isHighlighted={isHighlighted}
                    highlightRef={isHighlighted ? highlightRef : null}
                    watchedKey={watchedKey}
                    isWatched={watchedKey ? !!watched?.[watchedKey] : false}
                    onMarkWatched={
                      watchedKey
                        ? () =>
                            onMarkWatched?.(watchedKey, {
                              id: dl.tmdbId || dl.mediaId,
                              media_type: dl.mediaType,
                              title: dl.mediaType === "movie" ? dl.name : undefined,
                              name: dl.mediaType === "tv" ? dl.name : undefined,
                              poster_path: dl.posterPath || null,
                              season: dl.season != null ? Number(dl.season) : null,
                              episode: dl.episode != null ? Number(dl.episode) : null,
                            })
                        : null
                    }
                    onMarkUnwatched={
                      watchedKey ? () => onMarkUnwatched?.(watchedKey) : null
                    }
                    onSelect={
                      dl.tmdbId && dl.mediaType
                        ? () =>
                            onSelect?.({
                              id: dl.tmdbId,
                              media_type: dl.mediaType,
                              title:
                                dl.mediaType === "movie" ? dl.name : undefined,
                              name: dl.mediaType === "tv" ? dl.name : undefined,
                              poster_path: dl.posterPath || null,
                              season:
                                dl.mediaType === "tv" && dl.season != null
                                  ? Number(dl.season)
                                  : undefined,
                            })
                        : null
                    }
                    onOpenSubtitleDownloader={
                      dl.tmdbId ? () => setSubtitleModalDl(dl) : null
                    }
                    onOpenLog={
                      dl.logPath && dl.status === "error"
                        ? () => window.electron.openPath(dl.logPath)
                        : null
                    }
                  />
                );
              })}
            </div>
          ) : (
            <div className="dl-page__empty-text">
              {q
                ? t("downloads.noMatch", { query: searchQuery })
                : downloads.length === 0 && localFiles.length === 0
                  ? t("downloads.noLocalFilesYet")
                  : t("downloads.noCompletedFound")}
            </div>
          )}
        </div>

        {downloads.length === 0 &&
          localFiles.length === 0 &&
          active.length === 0 && (
            <div className="empty-state">
              <DownloadIcon />
              <h3>{t("downloads.empty.title")}</h3>
              <p>{t("downloads.empty.description")}</p>
            </div>
          )}
        </div>
      )}
    </div>
  );
}

// ── Active download card ───────────────────────────────────────────────────────
const ActiveCard = memo(function ActiveCard({
  dl,
  title,
  onDelete,
  onSelect,
  onPause,
  onResume,
}) {
  const { t } = useTranslation();
  const [sure, setSure] = useState(false);
  const pct = dl.progress || 0;
  const paused = dl.status === "paused";
  const code =
    dl.mediaType === "tv" && dl.season != null && dl.episode != null
      ? `S${pad2(dl.season)}E${pad2(dl.episode)}`
      : null;
  const eta = (() => {
    if (paused || !dl.speed || !dl.size || !dl.size.includes("/")) return null;
    const [done, total] = dl.size.split("/").map(parseSize);
    const speed = parseSize(dl.speed);
    if (!total || !speed || total <= done) return null;
    const seconds = Math.round((total - done) / speed);
    if (!Number.isFinite(seconds) || seconds <= 0) return null;
    const minutes = Math.floor(seconds / 60);
    return minutes > 0
      ? `${minutes}m ${String(seconds % 60).padStart(2, "0")}s`
      : `${seconds}s`;
  })();
  // Removing a download that is half way through asks once more.
  const remove = () => {
    if (sure) {
      setSure(false);
      onDelete();
      return;
    }
    setSure(true);
    setTimeout(() => setSure(false), 4000);
  };

  return (
    <div className={`dl-card dl-card-active${paused ? " dl-card-active--paused" : ""}`}>
      <div className="dl-card__header">
        <Poster posterPath={dl.posterPath} size={44} />
        <div className="dl-card__info">
          <div
            className={`dl-card__name${onSelect ? " dl-card__title--clickable" : ""}`}
            onClick={onSelect || undefined}
            onMouseEnter={(e) => {
              if (onSelect) e.currentTarget.style.color = "var(--text)";
            }}
            onMouseLeave={(e) => {
              if (onSelect) e.currentTarget.style.color = "";
            }}
            title={onSelect ? t("downloads.openName", { name: dl.name }) : undefined}
          >
            {dl.seriesName || dl.name}
          </div>
          {code && (
            <div className="dl-card__episode">
              <span className="dl-card__code">{code}</span>
              {title || dl.name}
            </div>
          )}
          <div className="dl-card__meta">
            {paused ? (
              <span>
                {dl.size?.includes("/")
                  ? t("downloads.pausedAtOf", {
                      done: String(dl.size).split("/")[0].trim(),
                      total: String(dl.size).split("/")[1].trim(),
                    })
                  : t("downloads.pausedAt", { size: dl.size || "—" })}
              </span>
            ) : (
              <>
                {dl.speed && <span>↓ {dl.speed}</span>}
                {dl.size && <span>{dl.size}</span>}
              </>
            )}
            {eta && (
              <span
                title={t("downloads.fragments", {
                  done: dl.completedFragments || 0,
                  total: dl.totalFragments,
                })}
              >
                {t("downloads.eta", { time: eta })}
              </span>
            )}
            {dl.subtitles?.length > 0 && (
              <span
                style={{
                  fontSize: 10,
                  fontWeight: 700,
                  padding: "1px 6px",
                  borderRadius: 3,
                  background: "rgba(99,202,183,0.12)",
                  color: "#63cab7",
                  border: "1px solid rgba(99,202,183,0.25)",
                }}
                title={dl.subtitles
                  .map((s) => s.lang?.toUpperCase())
                  .join(", ")}
              >
                <SubtitlesIcon
                  size={11}
                  style={{ verticalAlign: "middle", marginRight: 3 }}
                />
                {dl.subtitles
                  .map((s) => (s.lang || "?").toUpperCase())
                  .join(" · ")}
              </span>
            )}
          </div>
        </div>
        <div className="dl-card__right">
          <span className={`dl-chip dl-chip--${paused ? "paused" : "live"}`}>
            {!paused && <span className="dl-chip__dot" />}
            {paused
              ? t("downloads.status.paused")
              : t("downloads.status.downloading")}
          </span>
          <button
            className="btn btn-ghost btn--sm"
            onClick={paused ? onResume : onPause}
            title={paused ? t("downloads.resume") : t("downloads.pause")}
          >
            {paused ? <PlayIcon /> : <PauseIcon />}{" "}
            {paused ? t("downloads.resume") : t("downloads.pause")}
          </button>
          <button
            className={`btn btn-ghost btn--sm dl-card__remove${sure ? " dl-card__remove--sure" : ""}`}
            onClick={remove}
            title={sure ? t("downloads.confirmRemove") : t("downloads.remove")}
          >
            <TrashIcon />{" "}
            {sure ? t("downloads.confirmRemove") : t("downloads.remove")}
          </button>
        </div>
      </div>
      <div className="dl-card__bar-row">
        <div className="dl-card__bar-wrap">
          <div
            className={`dl-card__bar-fill${pct > 0 && !paused ? " dl-card__bar-fill--active" : ""}`}
            style={{ width: `${Math.min(pct, 100)}%` }}
          />
        </div>
        <span className="dl-card__pct">{Math.round(pct)}%</span>
      </div>
      {dl.lastMessage && !/^Segment\b/i.test(dl.lastMessage) && (
        <div className="dl-card__log">{dl.lastMessage}</div>
      )}
    </div>
  );
});

// ── Helpers ───────────────────────────────────────────────────────────────────
function secsToHms(s) {
  if (!s || s <= 0) return null;
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const sec = Math.floor(s % 60);
  return [h, m, sec].map((v) => String(v).padStart(2, "0")).join(":");
}

function hmsToSecs(str) {
  const parts = str.trim().split(":").map(Number);
  if (parts.some(isNaN)) return null;
  if (parts.length === 3) return parts[0] * 3600 + parts[1] * 60 + parts[2];
  if (parts.length === 2) return parts[0] * 60 + parts[1];
  if (parts.length === 1 && parts[0] >= 0) return parts[0];
  return null;
}

const PROGRESS_TIME_PREFIX = "dlTime_";
const DURATION_PREFIX = "dlDur_";

// ── Local file / completed download card ──────────────────────────────────────
const LocalFileCard = memo(function LocalFileCard({
  dl,
  fileExists,
  onWatch,
  onShowFolder,
  onDelete,
  onDeleteTitle,
  root = "",
  isHighlighted,
  highlightRef,
  isWatched,
  onMarkWatched,
  onMarkUnwatched,
  onSelect,
  watchedKey,
  onHistory,
  onOpenSubtitleDownloader,
  onOpenLog,
}) {
  const { t } = useTranslation();
  const isDownload = !dl.isLocalOnly;
  const canWatch = !!fileExists && !!dl.filePath;
  const hasSubs = (dl.subtitlePaths?.length ?? 0) > 0;
  const subLangs = hasSubs
    ? dl.subtitlePaths
        .map((s) =>
          s.lang ? s.lang.toUpperCase() : t("downloads.subs.unknown"),
        )
        .join(" · ")
    : "";

  const storageKey = watchedKey ? PROGRESS_TIME_PREFIX + watchedKey : null;
  const durKey = dl.id ? DURATION_PREFIX + dl.id : null;
  const [savedSecs, setSavedSecs] = useState(() =>
    storageKey ? (storage.get(storageKey) ?? null) : null,
  );
  const [showPopover, setShowPopover] = useState(false);
  const [sure, setSure] = useState(false);
  const [popoverSecs, setPopoverSecs] = useState(0);
  const [popoverHH, setPopoverHH] = useState("00");
  const [popoverMM, setPopoverMM] = useState("00");
  const [popoverSS, setPopoverSS] = useState("00");
  const [videoDuration, setVideoDuration] = useState(() =>
    durKey ? (storage.get(durKey) ?? null) : null,
  );
  const [durationLoading, setDurationLoading] = useState(false);
  const popoverRef = useRef(null);
  const fetchingRef = useRef(false);
  const hhRef = useRef(null);
  const mmRef = useRef(null);
  const ssRef = useRef(null);

  // Re-sync from storage when key changes (picks up progress from online watching)
  useEffect(() => {
    if (!storageKey) return;
    setSavedSecs(storage.get(storageKey) ?? null);
  }, [storageKey]);

  // Fetch video duration once when popover first opens
  useEffect(() => {
    if (
      !showPopover ||
      !dl.filePath ||
      videoDuration !== null ||
      fetchingRef.current
    )
      return;
    if (!window.electron?.getVideoDuration) return;
    let mounted = true;
    fetchingRef.current = true;
    setDurationLoading(true);
    window.electron
      .getVideoDuration(dl.filePath)
      .then((res) => {
        if (mounted && res?.ok && res.duration > 0) {
          setVideoDuration(res.duration);
          if (durKey) storage.set(durKey, res.duration);
        }
      })
      .catch(() => {})
      .finally(() => {
        if (mounted) {
          setDurationLoading(false);
        }
        fetchingRef.current = false;
      });
    return () => {
      mounted = false;
    };
  }, [showPopover, dl.filePath, videoDuration, durKey]);

  // Close on outside click
  useEffect(() => {
    if (!showPopover) return;
    const handler = (e) => {
      if (popoverRef.current && !popoverRef.current.contains(e.target))
        setShowPopover(false);
    };
    const tid = setTimeout(
      () => document.addEventListener("mousedown", handler),
      0,
    );
    return () => {
      clearTimeout(tid);
      document.removeEventListener("mousedown", handler);
    };
  }, [showPopover]);

  const openPopover = useCallback(() => {
    const s = savedSecs ?? 0;
    setPopoverSecs(s);
    const hms = secsToHms(s) ?? "00:00:00";
    const [hh, mm, ss] = hms.split(":");
    setPopoverHH(hh ?? "00");
    setPopoverMM(mm ?? "00");
    setPopoverSS(ss ?? "00");
    setShowPopover(true);
  }, [savedSecs]);

  const handleSliderChange = useCallback((e) => {
    const s = Number(e.target.value);
    setPopoverSecs(s);
    const hms = secsToHms(s) ?? "00:00:00";
    const [hh, mm, ss] = hms.split(":");
    setPopoverHH(hh ?? "00");
    setPopoverMM(mm ?? "00");
    setPopoverSS(ss ?? "00");
  }, []);

  const makeSegmentHandler = useCallback(
    (setter, nextRef) => (e) => {
      const raw = e.target.value.replace(/\D/g, "").slice(0, 2);
      setter(raw);
      if (raw.length === 2 && nextRef?.current) nextRef.current.focus();
      const hh = setter === setPopoverHH ? raw : popoverHH;
      const mm = setter === setPopoverMM ? raw : popoverMM;
      const ss = setter === setPopoverSS ? raw : popoverSS;
      const s = hmsToSecs(`${hh}:${mm}:${ss}`);
      if (s !== null) setPopoverSecs(s);
    },
    [popoverHH, popoverMM, popoverSS],
  );

  const commitPopover = useCallback(() => {
    const str = `${popoverHH}:${popoverMM}:${popoverSS}`;
    let s = hmsToSecs(str);
    if (s === null) s = popoverSecs;
    if (s !== null && storageKey) {
      const clamped = videoDuration
        ? Math.min(Math.max(0, s), videoDuration)
        : Math.max(0, s);
      storage.set(storageKey, clamped);
      setSavedSecs(clamped);
    }
    setShowPopover(false);
  }, [popoverHH, popoverMM, popoverSS, popoverSecs, storageKey, videoDuration]);

  const resetProgress = useCallback(() => {
    if (storageKey) {
      storage.set(storageKey, null);
      setSavedSecs(null);
    }
    setShowPopover(false);
  }, [storageKey]);

  const handleWatch = useCallback(() => {
    if (!dl.filePath) return;
    // Update watch history when playing from downloads
    if (onHistory && dl.tmdbId && dl.mediaType) {
      onHistory({
        id: dl.tmdbId,
        title: dl.mediaType === "movie" ? dl.name : undefined,
        name: dl.mediaType === "tv" ? dl.name : undefined,
        poster_path: dl.posterPath || null,
        media_type: dl.mediaType,
        season: dl.season != null ? Number(dl.season) : null,
        episode: dl.episode != null ? Number(dl.episode) : null,
      });
    }
    if (savedSecs > 0 && window.electron?.openPathAtTime) {
      window.electron.openPathAtTime(dl.filePath, savedSecs, dl.subtitlePaths);
    } else {
      onWatch(dl.subtitlePaths);
    }
  }, [dl.filePath, savedSecs, onWatch, onHistory, dl]);

  const progressLabel = (() => {
    if (isWatched) return null;
    if (!storageKey) return null;
    if (!savedSecs) return t("downloads.notStarted");
    return videoDuration
      ? `${secsToHms(savedSecs)} / ${secsToHms(videoDuration)}`
      : secsToHms(savedSecs);
  })();

  return (
    <div
      ref={highlightRef}
      className={`dl-card${isHighlighted ? " dl-card-highlighted" : ""}`}
    >
      <div className="dl-card__row">
        <div
          className={`dl-card__poster-wrap${onSelect ? " dl-card__poster-wrap--clickable" : ""}`}
          onClick={onSelect || undefined}
          title={onSelect ? t("downloads.goToPage") : undefined}
          onMouseEnter={(e) => {
            if (onSelect) e.currentTarget.style.opacity = "0.75";
          }}
          onMouseLeave={(e) => {
            e.currentTarget.style.opacity = "1";
          }}
        >
          <FileTile filePath={dl.filePath} />
        </div>

        <div className="dl-card__body">
          <div className="dl-card__title-row">
            <div
              className={`dl-card__title${onSelect ? " dl-card__title--clickable" : ""}`}
              onClick={onSelect || undefined}
              onMouseEnter={(e) => {
                if (onSelect) e.currentTarget.style.color = "var(--red)";
              }}
              onMouseLeave={(e) => {
                e.currentTarget.style.color = "";
              }}
              title={onSelect ? t("downloads.openName", { name: dl.name }) : undefined}
            >
              {dl.name}
            </div>
            {isWatched && (
              <span className="dl-card__watched-icon" title={t("downloads.watched")}>
                <WatchedIcon size={14} />
              </span>
            )}
            {hasSubs && (
              <span
                className="dl-card__subs"
                title={t("downloads.subs.withLangs", { langs: subLangs })}
                onClick={onOpenSubtitleDownloader || undefined}
              >
                <SubtitlesIcon size={11} />
                {subLangs}
              </span>
            )}
          </div>

          <span className="dl-card__path" title={dl.filePath}>
            {folderOf(relativePath(dl.filePath, root))}
          </span>

          <div className="dl-card__meta">
            <span className="dl-card__facts">
            <span className={`dl-card__tag${isDownload ? "" : " dl-card__tag--free"}`}>
              {!isDownload
                ? t("downloads.untrackedTag")
                : STATUS_LABEL_KEY[dl.status]
                  ? t(STATUS_LABEL_KEY[dl.status])
                  : dl.status}
            </span>
            {dl.completedAt && <span>{timeAgo(dl.completedAt)}</span>}
            {dl.size && <span>{dl.size}</span>}
            </span>
            <span className="dl-card__chips">
            {fileExists === false && (
              <span className="dl-status--missing">
                {t("downloads.fileMissing")}
              </span>
            )}

<span className="dl-card__slot dl-card__slot--watch">            {progressLabel !== null && storageKey && savedSecs > 0 && (
              <span style={{ position: "relative", display: "inline-flex" }}>
                <span
                  className={`dl-progress-pill${savedSecs ? " dl-progress-pill--active" : " dl-progress-pill--empty"}`}
                  onClick={openPopover}
                  title={t("downloads.setWatchProgress")}
                  style={{ cursor: "pointer", userSelect: "none" }}
                >
                  <span className="dl-progress-pill__label">
                    {progressLabel}
                  </span>
                </span>

                {showPopover && (
                  <div
                    ref={popoverRef}
                    style={{
                      position: "absolute",
                      bottom: "calc(100% + 6px)",
                      left: 0,
                      zIndex: 9999,
                      background: "var(--surface)",
                      border: "1px solid var(--border)",
                      borderRadius: 10,
                      padding: "10px 12px 9px",
                      width: 240,
                      boxShadow: "0 6px 24px rgba(0,0,0,0.55)",
                      display: "flex",
                      flexDirection: "column",
                      gap: 7,
                    }}
                  >
                    {/* Header: time display + close */}
                    <div
                      style={{
                        display: "flex",
                        alignItems: "baseline",
                        justifyContent: "space-between",
                      }}
                    >
                      <div
                        style={{
                          display: "flex",
                          alignItems: "baseline",
                          gap: 4,
                        }}
                      >
                        <span
                          style={{
                            fontSize: 16,
                            fontWeight: 700,
                            fontVariantNumeric: "tabular-nums",
                            color: "var(--text)",
                          }}
                        >
                          {secsToHms(popoverSecs) ?? "00:00:00"}
                        </span>
                        <span
                          style={{
                            fontSize: 11,
                            color: "var(--text3)",
                            fontVariantNumeric: "tabular-nums",
                          }}
                        >
                          {durationLoading
                            ? "/ …"
                            : videoDuration
                              ? `/ ${secsToHms(videoDuration)}`
                              : ""}
                        </span>
                      </div>
                      <button
                        className="icon-btn"
                        onClick={() => setShowPopover(false)}
                        style={{ fontSize: 12, padding: "0 3px" }}
                      >
                        ✕
                      </button>
                    </div>

                    {/* Slider (only when duration known) */}
                    {videoDuration && (
                      <div>
                        <input
                          type="range"
                          aria-label={t("downloads.resumeAt", { time: secsToHms(popoverSecs) })}
                          min={0}
                          max={Math.floor(videoDuration)}
                          step={1}
                          value={Math.min(
                            popoverSecs,
                            Math.floor(videoDuration),
                          )}
                          onChange={handleSliderChange}
                          style={{ "--fill": rangeFill(popoverSecs, 0, Math.floor(videoDuration)) }}
                        />
                        <div
                          style={{
                            display: "flex",
                            justifyContent: "space-between",
                            fontSize: 10,
                            color: "var(--text3)",
                            marginTop: 1,
                          }}
                        >
                          <span>0:00</span>
                          <span
                            style={{ fontWeight: 600, color: "var(--text2)" }}
                          >
                            {Math.round((popoverSecs / videoDuration) * 100)}%
                          </span>
                          <span>{secsToHms(videoDuration)}</span>
                        </div>
                      </div>
                    )}

                    {/* Text input + Reset + Save */}
                    <div style={{ display: "flex", gap: 5 }}>
                      <div
                        className="time-field"
                        style={{
                          flex: 1,
                          minWidth: 0,
                          display: "flex",
                          alignItems: "center",
                          background: "var(--surface2)",
                          border: "1px solid var(--border)",
                          borderRadius: 6,
                          padding: "4px 8px",
                          gap: 2,
                        }}
                        onFocus={(e) => {
                          e.currentTarget.style.borderColor = "var(--red)";
                        }}
                        onBlur={(e) => {
                          if (!e.currentTarget.contains(e.relatedTarget))
                            e.currentTarget.style.borderColor = "var(--border)";
                        }}
                      >
                        {[
                          {
                            ref: hhRef,
                            value: popoverHH,
                            setter: setPopoverHH,
                            next: mmRef,
                            label: "HH",
                            placeholderKey: "downloads.popover.hours",
                          },
                          {
                            ref: mmRef,
                            value: popoverMM,
                            setter: setPopoverMM,
                            next: ssRef,
                            label: "MM",
                            placeholderKey: "downloads.popover.minutes",
                          },
                          {
                            ref: ssRef,
                            value: popoverSS,
                            setter: setPopoverSS,
                            next: null,
                            label: "SS",
                            placeholderKey: "downloads.popover.seconds",
                          },
                        ].map(({ ref, value, setter, next, label, placeholderKey }, i) => (
                          <span
                            key={label}
                            style={{
                              display: "flex",
                              alignItems: "center",
                              gap: 2,
                            }}
                          >
                            {i > 0 && (
                              <span
                                style={{
                                  color: "var(--text3)",
                                  fontWeight: 700,
                                  fontSize: 13,
                                  userSelect: "none",
                                }}
                              >
                                :
                              </span>
                            )}
                            <input
                              ref={ref}
                              type="text"
                              inputMode="numeric"
                              aria-label={t(placeholderKey)}
                              maxLength={2}
                              value={value}
                              placeholder={t(placeholderKey)}
                              autoFocus={i === 0}
                              onChange={makeSegmentHandler(setter, next)}
                              onFocus={(e) => e.target.select()}
                              onKeyDown={(e) => {
                                if (e.key === "Enter") commitPopover();
                                if (e.key === "Escape") setShowPopover(false);
                              }}
                              style={{
                                width: 26,
                                background: "transparent",
                                border: "none",
                                outline: "none",
                                color: "var(--text)",
                                fontSize: 12,
                                fontVariantNumeric: "tabular-nums",
                                fontWeight: 600,
                                textAlign: "center",
                                letterSpacing: "0.04em",
                                padding: 0,
                              }}
                            />
                          </span>
                        ))}
                      </div>
                      <button
                        className="btn btn-ghost btn--sm"
                        onClick={resetProgress}
                        style={{ fontSize: 11, padding: "4px 7px" }}
                        title={t("downloads.reset")}
                      >
                        ↺
                      </button>
                      <button
                        className="btn btn-primary btn--sm"
                        onClick={commitPopover}
                        style={{ fontSize: 11, padding: "4px 9px" }}
                      >
                        {t("downloads.save")}
                      </button>
                    </div>
                  </div>
                )}
              </span>
            )}
            </span></span>
          </div>
        </div>

        <div className="dl-card__actions">
          {canWatch && (
            <button
              className="btn btn-secondary dl-btn--sm dl-card__watch"
              onClick={handleWatch}
              title={
                savedSecs > 0
                  ? t("downloads.resumeAt", { time: secsToHms(savedSecs) })
                  : t("downloads.watch")
              }
            >
              <PlayIcon />{" "}
              {savedSecs > 0 ? t("downloads.resume") : t("downloads.play")}
            </button>
          )}
          {onMarkWatched ? (
            isWatched ? (
              <button
                className="dl-card__watched"
                onClick={onMarkUnwatched}
                title={t("downloads.markUnwatched")}
              >
                <WatchedIcon size={12} /> {t("downloads.watchedLabel")}
              </button>
            ) : (
              <button
                className="btn btn-ghost dl-btn--sm"
                onClick={onMarkWatched}
                title={t("downloads.markWatched")}
              >
                {t("downloads.markAsWatched")}
              </button>
            )
          ) : (
            <button
              className="btn btn-ghost dl-btn--sm"
              disabled
              title={t("downloads.untrackedNoTitle")}
            >
              {t("downloads.markAsWatched")}
            </button>
          )}
          {onOpenSubtitleDownloader ? (
            <button
              className="btn btn-ghost dl-btn--sm"
              onClick={onOpenSubtitleDownloader}
              title={
                hasSubs
                  ? t("downloads.subs.clickToManage", { langs: "" })
                  : t("downloads.subs.noneClickToDownload")
              }
            >
              <SubtitlesIcon size={13} /> {t("downloads.subs.manage")}
            </button>
          ) : (
            <button
              className="btn btn-ghost dl-btn--sm"
              disabled
              title={t("downloads.untrackedNoTitle")}
            >
              <SubtitlesIcon size={13} /> {t("downloads.subs.manage")}
            </button>
          )}
          {dl.filePath && (
            <button
              className="btn btn-ghost dl-btn--sm"
              onClick={onShowFolder}
              title={t("downloads.showInFolder")}
            >
              <FolderIcon /> {t("downloads.folder")}
            </button>
          )}
          {onDelete && (
            <button
              className={`icon-btn dl-card__delete${sure ? " dl-card__delete--sure" : ""}`}
              onClick={() => {
                if (sure) {
                  setSure(false);
                  onDelete();
                  return;
                }
                setSure(true);
                setTimeout(() => setSure(false), 4000);
              }}
              title={sure ? t("downloads.confirmRemove") : onDeleteTitle || t("downloads.delete")}
            >
              <TrashIcon />
            </button>
          )}
          {onOpenLog && dl.logPath && dl.status === "error" && (
            <button
              className="btn btn-ghost dl-btn--sm"
              onClick={onOpenLog}
              title={t("downloads.openErrorLog")}
              style={{ color: "var(--red)", fontSize: 11 }}
            >
              {t("downloads.viewLog")}
            </button>
          )}
        </div>
      </div>
    </div>
  );
});
