import { useState, useEffect, useCallback, useMemo } from "react";
import { useTranslation, Trans } from "react-i18next";
import { CloseIcon, DownloadIcon, SettingsIcon, SubtitlesIcon } from "./Icons";
import {
  storage,
  STORAGE_KEYS,
  secureStorage,
  isElectron,
} from "../utils/storage";
import {
  SUBTITLE_LANGUAGES,
  LANG_LABEL,
  sourceBadgeStyle,
  sourceBadgeLabel,
} from "../utils/subtitles";
import { sourceResolver } from "../utils/playerSources.mjs";
import { fetchArabicTitles } from "../utils/api";

// ── Subtitle Browser (standalone component to avoid re-mount on parent re-render) ──
export function SubtitleBrowser({
  tmdbId,
  mediaType,
  season,
  episode,
  subdlApiKey,
  wyzieApiKey,
  selectedSubs,
  setSelectedSubs,
  onClose,
  defaultLang,
}) {
  const { t, i18n } = useTranslation();
  const [langFilter, setLangFilter] = useState(defaultLang);
  const [browseResults, setBrowseResults] = useState(null);
  const [browsing, setBrowsing] = useState(false);
  const [browseError, setBrowseError] = useState(null);

  const doSearch = async (lang) => {
    setBrowsing(true);
    setBrowseError(null);
    try {
      const res = await window.electron.searchSubtitles({
        tmdbId,
        mediaType,
        season,
        episode,
        languages: lang || "",
        subdlApiKey,
        wyzieApiKey,
      });
      if (!res.ok) {
        const errMsg = res.error || t("downloadModal.searchFailed");
        const is403 =
          errMsg.includes("403") ||
          errMsg.toLowerCase().includes("cannot consume");
        setBrowseError(
          is403
            ? t("downloadModal.apiError403")
            : errMsg,
        );
        setBrowseResults([]);
      } else setBrowseResults(res.results);
    } catch (e) {
      setBrowseError(e.message);
      setBrowseResults([]);
    } finally {
      setBrowsing(false);
    }
  };

  useEffect(() => {
    doSearch(langFilter);
  }, []);

  return (
    <div
      style={{
        position: "fixed",
        inset: 0,
        zIndex: 999999,
        background: "rgba(0,0,0,0.75)",
        backdropFilter: "blur(6px)",
        display: "flex",
        alignItems: "center",
        justifyContent: "center",
      }}
      onClick={() => onClose()}
    >
      <div
        style={{
          background: "var(--surface)",
          border: "1px solid var(--border)",
          borderRadius: 12,
          width: 580,
          maxWidth: "95vw",
          maxHeight: "80vh",
          display: "flex",
          flexDirection: "column",
          boxShadow: "0 24px 64px rgba(0,0,0,0.6)",
        }}
        onClick={(e) => e.stopPropagation()}
      >
        <div
          style={{
            display: "flex",
            alignItems: "center",
            justifyContent: "space-between",
            padding: "16px 20px",
            borderBottom: "1px solid var(--border)",
          }}
        >
          <span
            style={{
              fontWeight: 600,
              fontSize: 15,
              display: "flex",
              alignItems: "center",
              gap: 6,
            }}
          >
            <SubtitlesIcon size={14} />{" "}
            {selectedSubs.length > 0
              ? t("downloadModal.browser.titleSelected", {
                  count: selectedSubs.length,
                })
              : t("downloadModal.browser.title")}
          </span>
          <button className="icon-btn" onClick={() => onClose()}>
            <CloseIcon />
          </button>
        </div>

        <div
          style={{
            padding: "10px 16px",
            borderBottom: "1px solid var(--border)",
            display: "flex",
            gap: 8,
            alignItems: "center",
            flexWrap: "wrap",
          }}
        >
          <span style={{ fontSize: 12, color: "var(--text3)" }}>
            {t("downloadModal.browser.language")}
          </span>
          <select
            value={langFilter}
            onChange={(e) => {
              setLangFilter(e.target.value);
              doSearch(e.target.value);
            }}
            style={{
              background: "var(--surface2)",
              border: "1px solid var(--border)",
              borderRadius: 6,
              color: "var(--text)",
              padding: "5px 10px",
              fontSize: 12,
              cursor: "pointer",
            }}
          >
            <option value="">{t("downloadModal.browser.allLanguages")}</option>
            {SUBTITLE_LANGUAGES.map((l) => (
              <option key={l.code} value={l.code}>
                {l.label}
              </option>
            ))}
          </select>
        </div>

        <div style={{ overflowY: "auto", flex: 1, padding: "4px 0" }}>
          {browsing && (
            <div
              style={{
                display: "flex",
                alignItems: "center",
                justifyContent: "center",
                gap: 10,
                padding: 24,
                color: "var(--text3)",
                fontSize: 13,
              }}
            >
              <div
                className="spinner"
                style={{ width: 16, height: 16, borderWidth: 2 }}
              />{" "}
              {t("downloadModal.searching")}
            </div>
          )}
          {browseError && (
            <div
              style={{
                padding: "16px 20px",
                color: "var(--red)",
                fontSize: 13,
              }}
            >
              ⚠ {browseError}
            </div>
          )}
          {!browsing && browseResults?.length === 0 && (
            <div
              style={{
                padding: "20px",
                color: "var(--text3)",
                fontSize: 13,
                textAlign: "center",
              }}
            >
              {t("downloadModal.noSubtitlesFound")}
            </div>
          )}
          {!browsing &&
            browseResults?.map((r) => {
              const isSelected = selectedSubs.some(
                (s) => s.file_id === r.file_id,
              );
              return (
                <div
                  key={r.file_id}
                  onClick={() => {
                    setSelectedSubs((prev) =>
                      isSelected
                        ? prev.filter((s) => s.file_id !== r.file_id)
                        : [...prev, r],
                    );
                  }}
                  style={{
                    padding: "9px 16px",
                    cursor: "pointer",
                    borderBottom: "1px solid var(--border)",
                    background: isSelected
                      ? "color-mix(in srgb, var(--red) 8%, transparent)"
                      : "transparent",
                    display: "flex",
                    alignItems: "flex-start",
                    gap: 10,
                    transition: "background 0.12s",
                  }}
                  onMouseEnter={(e) => {
                    if (!isSelected)
                      e.currentTarget.style.background = "var(--surface2)";
                  }}
                  onMouseLeave={(e) => {
                    e.currentTarget.style.background = isSelected
                      ? "color-mix(in srgb, var(--red) 8%, transparent)"
                      : "transparent";
                  }}
                >
                  {/* Checkbox */}
                  <div
                    style={{
                      width: 16,
                      height: 16,
                      borderRadius: 3,
                      border: `2px solid ${isSelected ? "var(--red)" : "var(--border)"}`,
                      background: isSelected ? "var(--red)" : "transparent",
                      flexShrink: 0,
                      marginTop: 2,
                      display: "flex",
                      alignItems: "center",
                      justifyContent: "center",
                      transition: "all 0.15s",
                    }}
                  >
                    {isSelected && (
                      <span
                        style={{ color: "#fff", fontSize: 10, lineHeight: 1 }}
                      >
                        ✓
                      </span>
                    )}
                  </div>
                  <div style={{ flex: 1, minWidth: 0 }}>
                    <div
                      style={{
                        display: "flex",
                        alignItems: "center",
                        gap: 5,
                        marginBottom: 3,
                        flexWrap: "wrap",
                      }}
                    >
                      <span
                        style={{
                          fontSize: 10,
                          fontWeight: 700,
                          padding: "1px 6px",
                          borderRadius: 3,
                          background: "rgba(99,202,183,0.15)",
                          color: "#63cab7",
                          border: "1px solid rgba(99,202,183,0.3)",
                          textTransform: "uppercase",
                        }}
                      >
                        {r.language}
                      </span>
                      <span style={sourceBadgeStyle(r)}>
                        {sourceBadgeLabel(r)}
                      </span>
                      {r.hearing_impaired && (
                        <span
                          style={{ fontSize: 10, color: "var(--text3)" }}
                          title={t("downloadModal.browser.hearingImpaired")}
                        >
                          ♿
                        </span>
                      )}
                      {r.ai_translated && (
                        <span
                          style={{ fontSize: 10, color: "var(--text3)" }}
                          title={t("downloadModal.browser.aiTranslated")}
                        >
                          🤖
                        </span>
                      )}
                      {r.from_trusted && (
                        <span
                          style={{ fontSize: 10, color: "#4caf50" }}
                          title={t("downloadModal.browser.trusted")}
                        >
                          ✓
                        </span>
                      )}
                    </div>
                    <div
                      style={{
                        fontSize: 13,
                        color: "var(--text)",
                        marginBottom: 2,
                        overflow: "hidden",
                        textOverflow: "ellipsis",
                        whiteSpace: "nowrap",
                      }}
                    >
                      {r.release ||
                        r.file_name ||
                        t("downloadModal.subtitleFallbackName", {
                          lang: r.language.toUpperCase(),
                        })}
                    </div>
                    <div style={{ fontSize: 11, color: "var(--text3)" }}>
                      {t("downloadModal.browser.uploaderDownloads", {
                        uploader: r.uploader ?? "",
                        downloads: (r.download_count || 0).toLocaleString(i18n.language),
                      })}
                    </div>
                  </div>
                </div>
              );
            })}
        </div>

        <div
          style={{
            padding: "10px 16px",
            borderTop: "1px solid var(--border)",
            display: "flex",
            alignItems: "center",
            justifyContent: "space-between",
            gap: 12,
          }}
        >
          <span style={{ fontSize: 11, color: "var(--text3)" }}>
            {selectedSubs.length === 0
              ? t("downloadModal.browser.clickRows")
              : t("downloadModal.browser.subtitlesSelected", {
                  count: selectedSubs.length,
                })}
          </span>
          <button
            className="btn btn-primary"
            style={{ padding: "6px 18px", fontSize: 13 }}
            onClick={() => onClose()}
          >
            {t("downloadModal.done")}
          </button>
        </div>
      </div>
    </div>
  );
}

export default function DownloadModal({
  onClose,
  m3u8Url,
  streamHeaders = {},
  subtitles = [],
  mediaName,
  onOpenSettings,
  onDownloadStarted,
  onNotify,
  onViewDownloads,
  seriesName,
  followRedirects = true,
  // Everything needed to resolve the stream when nothing has played yet.
  resolve = null,
  mediaId,
  mediaType,
  season,
  episode,
  posterPath,
  tmdbId,
}) {
  const { t } = useTranslation();
  const [downloadPath, setDownloadPath] = useState(
    () => storage.get("downloadPath") || "",
  );
  const [settingPath, setSettingPath] = useState(false);
  const [downloadStatus, setDownloadStatus] = useState(null);
  const [externalStatus, setExternalStatus] = useState(null); // null | {ok, text}
  const [ownStream, setOwnStream] = useState(null);
  const [resolving, setResolving] = useState(false);
  const [resolveNote, setResolveNote] = useState(null);
  // The stream can still be resolving when the modal opens; after a few
  // seconds of nothing the waiting spinner is replaced by an explanation and
  // a way to resolve again.
  const [streamTimedOut, setStreamTimedOut] = useState(false);
  useEffect(() => {
    if (m3u8Url) {
      setStreamTimedOut(false);
      return undefined;
    }
    const timer = setTimeout(() => setStreamTimedOut(true), 6000);
    return () => clearTimeout(timer);
  }, [m3u8Url]);

  const [subEnabled, setSubEnabled] = useState(
    () =>
      storage.get(STORAGE_KEYS.SUBTITLE_ENABLED) !== 0 &&
      storage.get(STORAGE_KEYS.SUBTITLE_ENABLED) !== "0",
  );
  const [subdlApiKey, setSubdlApiKey] = useState("");
  const [wyzieApiKey, setWyzieApiKey] = useState(null); // null = not yet loaded

  useEffect(() => {
    let mounted = true;
    Promise.all([
      secureStorage.get(STORAGE_KEYS.SUBDL_API_KEY),
      secureStorage.get(STORAGE_KEYS.WYZIE_API_KEY),
    ]).then(([subdl, wyzie]) => {
      if (!mounted) return;
      if (subdl) setSubdlApiKey(subdl);
      const wyzieKey = wyzie || "";
      setWyzieApiKey(wyzieKey);
    });
    return () => {
      mounted = false;
    };
  }, []);
  const defaultLang = storage.get(STORAGE_KEYS.SUBTITLE_LANG) || "en";

  const [subResults, setSubResults] = useState(null);
  const [subSearching, setSubSearching] = useState(false);
  const [subSearchError, setSubSearchError] = useState(null);
  const [selectedSubs, setSelectedSubs] = useState([]);
  const [showBrowser, setShowBrowser] = useState(false);

  const canSearchOS = isElectron && !!tmdbId;

  const searchSubtitles = useCallback(
    async (lang) => {
      if (!canSearchOS) return;
      setSubSearching(true);
      setSubSearchError(null);
      setSubResults(null);
      setSelectedSubs([]);
      try {
        const res = await window.electron.searchSubtitles({
          tmdbId,
          mediaType,
          season,
          episode,
          languages: lang,
          subdlApiKey,
          wyzieApiKey: wyzieApiKey || "",
        });
        if (!res.ok) {
          const errMsg = res.error || t("downloadModal.searchFailed");
          const is403 =
            errMsg.includes("403") ||
            errMsg.toLowerCase().includes("cannot consume");
          setSubSearchError(
            is403
              ? t("downloadModal.apiError403")
              : errMsg,
          );
          setSubResults([]);
          return;
        }
        setSubResults(res.results);
        if (res.results.length > 0) setSelectedSubs([res.results[0]]);
      } catch (e) {
        setSubSearchError(e.message);
        setSubResults([]);
      } finally {
        setSubSearching(false);
      }
    },
    [canSearchOS, tmdbId, mediaType, season, episode, subdlApiKey, wyzieApiKey],
  );

  useEffect(() => {
    if (!m3u8Url || !subEnabled || !canSearchOS) return;
    if (wyzieApiKey === null) return; // still loading
    if (!wyzieApiKey && !subdlApiKey) return;
    searchSubtitles(defaultLang);
  }, [m3u8Url, subEnabled, wyzieApiKey]);

  const pickDownloadFolder = async () => {
    const folder = await window.electron.pickFolder();
    if (folder) {
      setDownloadPath(folder);
      storage.set("downloadPath", folder);
      setSettingPath(false);
    }
  };

  // The page hands over the stream it already resolved; a download started
  // without playing resolves its own.
  const streamUrl = m3u8Url || ownStream?.url || null;
  const streamRequestHeaders =
    !m3u8Url && ownStream ? ownStream.headers || {} : streamHeaders;
  const streamFollowsRedirects =
    !m3u8Url && ownStream ? ownStream.followRedirects !== false : followRedirects;
  const resolveKey = useMemo(() => JSON.stringify(resolve ?? null), [resolve]);

  const resolveStream = useCallback(async () => {
    const api = window.electron;
    const args = JSON.parse(resolveKey || "null");
    if (!args?.sourceId || !api) return;
    setResolving(true);
    setResolveNote(null);
    try {
      const kind = sourceResolver(args.sourceId);
      if (kind === "arabic") {
        const altTitles =
          args.tmdbId != null && args.apiKey
            ? await fetchArabicTitles(args.type, args.tmdbId, args.apiKey).catch(() => [])
            : [];
        const res = await api.resolveArabicSource({ ...args, altTitles });
        if (res?.needsPicker) {
          setResolveNote(t("downloadModal.needsTitleChoice"));
          return;
        }
        if (!res?.ok || !res.url) {
          setResolveNote(res?.error || t("downloadModal.noStream"));
          return;
        }
        if (res.kind === "webview") {
          setResolveNote(t("downloadModal.webviewStream"));
          return;
        }
        setOwnStream({
          url: res.url,
          headers: res.headers || {},
          followRedirects: res.followRedirects !== false,
        });
        return;
      }
      if (kind === "embedwave") {
        const res = await api.resolveEmbedwaveSource({
          sourceId: args.sourceId,
          type: args.type,
          tmdbId: args.tmdbId,
          season: args.season,
          episode: args.episode,
          audioLang: "original",
        });
        if (!res?.ok || !res.source?.url) {
          setResolveNote(res?.error || t("downloadModal.noStream"));
          return;
        }
        setOwnStream({
          url: res.source.url,
          headers: res.source.headers || {},
          followRedirects: true,
        });
        return;
      }
      setResolveNote(t("downloadModal.playFirst"));
    } catch (error) {
      setResolveNote(error?.message || t("downloadModal.noStream"));
    } finally {
      setResolving(false);
    }
  }, [resolveKey, t]);

  useEffect(() => {
    if (m3u8Url || ownStream || resolving || !resolveKey || resolveKey === "null") return;
    resolveStream();
  }, [m3u8Url, ownStream, resolving, resolveKey, resolveStream]);

  const handleOpenExternal = async () => {
    if (!streamUrl || !isElectron) return;
    setExternalStatus({ ok: true, text: t("downloadModal.opening") });
    try {
      // Pass found subtitles (intercepted + selected from search) to the player
      const subs = [...subtitles];
      if (subEnabled) {
        for (const sub of selectedSubs) {
          if (sub.direct_url) subs.push({ url: sub.direct_url });
        }
      }
      const res = await window.electron.openStreamExternal({
        url: streamUrl,
        title: mediaName,
        subtitles: subs,
      });
      setExternalStatus(
        res?.ok
          ? {
              ok: true,
              text: t("downloadModal.openedIn", {
                player: res.player === "vlc" ? "VLC" : "mpv",
              }),
            }
          : { ok: false, text: res?.error || t("downloadModal.couldNotOpenExternal") },
      );
    } catch (e) {
      setExternalStatus({ ok: false, text: e.message });
    }
  };

  const handleDownload = async () => {
    // Nothing here may fail silently: every way out says why.
    if (!downloadPath) {
      setSettingPath(true);
      setDownloadStatus(t("downloadModal.pickFolderFirst"));
      return;
    }
    if (!streamUrl) {
      setDownloadStatus(t("downloadModal.noStreamYet"));
      return;
    }
    setDownloadStatus("starting");

    let resolvedSubs = [...subtitles];
    if (subEnabled && selectedSubs.length > 0) {
      for (const sub of selectedSubs) {
        try {
          let url = sub.direct_url || null;
          let resolvedFileName = null;
          if (!url && sub.file_id) {
            const urlRes = await window.electron.getSubtitleUrl({
              fileId: sub.file_id,
            });
            if (urlRes.ok) {
              url = urlRes.url;
              resolvedFileName = urlRes.file_name || null;
            }
          }
          if (url) {
            resolvedSubs.push({
              url,
              lang: sub.language,
              name: resolvedFileName || sub.release || sub.file_name,
              file_id: sub.file_id || null,
            });
          }
        } catch {}
      }
    }

    const payload = {
      m3u8Url: streamUrl,
      headers: streamRequestHeaders || {},
      followRedirects: streamFollowsRedirects,
      seriesName: seriesName || null,
      subtitles: resolvedSubs,
      name: mediaName,
      downloadPath,
      mediaId,
      mediaType,
      season,
      episode,
      posterPath: posterPath || null,
      tmdbId: tmdbId || mediaId || null,
    };
    let result;
    try {
      result = await window.electron.startDownload(payload);
    } catch (error) {
      setDownloadStatus(error?.message || t("downloadModal.failedToStart"));
      return;
    }

    if (result?.ok) {
      onDownloadStarted?.({
        id: result.id,
        name: mediaName,
        m3u8Url: streamUrl,
        downloadPath,
        filePath: null,
        status: "downloading",
        progress: 0,
        speed: "",
        size: "",
        totalFragments: 0,
        lastMessage: t("downloadModal.starting"),
        startedAt: Date.now(),
        completedAt: null,
        mediaId,
        mediaType,
        season,
        episode,
        posterPath: posterPath || null,
        tmdbId: tmdbId || mediaId || null,
        subtitles: resolvedSubs,
        subtitlePaths: [],
      });
      setDownloadStatus("ok");
      onNotify?.(t("downloadModal.ready.started"));
    } else {
      setDownloadStatus(result?.error || t("downloadModal.failedToStart"));
    }
  };

  // Shared by both engines: the start button, its outcome and the folder row.
  const startControls = (
    <>
      {downloadStatus !== "ok" && (
        <button
          className="btn btn-primary"
          onClick={handleDownload}
          disabled={downloadStatus === "starting"}
          style={{ width: "100%", justifyContent: "center" }}
        >
          <DownloadIcon />
          {downloadStatus === "starting"
            ? t("downloadModal.ready.startingEllipsis")
            : t("downloadModal.ready.startDownload")}
        </button>
      )}

      {downloadStatus === "ok" && (
        <div style={{ textAlign: "center", padding: "12px 0" }}>
          <div className="download-success" style={{ fontSize: 15, marginBottom: 8 }}>
            {t("downloadModal.ready.started")}
          </div>
          <div style={{ display: "flex", gap: 10, justifyContent: "center" }}>
            {onViewDownloads && (
              <button
                className="btn btn-secondary"
                style={{ fontSize: 13 }}
                onClick={() => {
                  onClose();
                  onViewDownloads();
                }}
              >
                {t("downloadModal.ready.viewInDownloads")}
              </button>
            )}
            <button className="btn btn-ghost" style={{ fontSize: 13 }} onClick={onClose}>
              {t("downloadModal.ready.closeTrack")}
            </button>
          </div>
        </div>
      )}
      {downloadStatus &&
        downloadStatus !== "ok" &&
        downloadStatus !== "starting" && (
          <div className="download-error">{downloadStatus}</div>
        )}

      <div
        style={{
          display: "flex",
          gap: 10,
          alignItems: "center",
          marginTop: 14,
        }}
      >
        <span style={{ fontSize: 12, color: "var(--text3)" }}>
          <Trans
            i18nKey="downloadModal.ready.saveTo"
            values={{ path: downloadPath }}
            components={{ code: <code /> }}
          />
        </span>
        <button
          className="btn btn-ghost"
          style={{ padding: "4px 10px", fontSize: 12 }}
          onClick={() => setSettingPath(true)}
        >
          {t("downloadModal.ready.change")}
        </button>
      </div>
    </>
  );

  // ── No download path ───────────────────────────────────────────────────────
  if (!downloadPath || settingPath) {
    return (
      <div className="modal-backdrop" onClick={onClose}>
        <div className="download-modal" onClick={(e) => e.stopPropagation()}>
          <div className="download-modal-header">
            <span style={{ display: "flex", alignItems: "center", gap: 8 }}>
              <DownloadIcon /> {t("downloadModal.setFolder.title")}
            </span>
            <button className="icon-btn" onClick={onClose}>
              <CloseIcon />
            </button>
          </div>
          <div style={{ padding: 24 }}>
            <div
              style={{
                fontSize: 14,
                color: "var(--text2)",
                marginBottom: 20,
                lineHeight: 1.6,
              }}
            >
              {settingPath ? (
                t("downloadModal.setFolder.chooseWhereSaved")
              ) : (
                <>
                  <span style={{ color: "var(--red)", fontWeight: 600 }}>
                    {t("downloadModal.setFolder.noFolderSet")}
                  </span>
                  <br />
                  {t("downloadModal.setFolder.chooseWhereToSave")}
                </>
              )}
            </div>
            <div
              style={{
                display: "flex",
                gap: 10,
                alignItems: "center",
                flexWrap: "wrap",
                marginBottom: 16,
              }}
            >
              <input
                className="apikey-input"
                style={{ flex: 1, minWidth: 200, marginBottom: 0 }}
                placeholder="/home/you/Movies"
                value={downloadPath}
                onChange={(e) => setDownloadPath(e.target.value)}
              />
              {isElectron && (
                <button
                  className="btn btn-secondary"
                  onClick={pickDownloadFolder}
                >
                  {t("downloadModal.setFolder.browse")}
                </button>
              )}
            </div>
            <div style={{ display: "flex", gap: 10 }}>
              <button
                className="btn btn-primary"
                style={{ flex: 1, justifyContent: "center" }}
                disabled={!downloadPath.trim()}
                onClick={() => {
                  storage.set("downloadPath", downloadPath.trim());
                  setSettingPath(false);
                }}
              >
                {t("downloadModal.confirm")}
              </button>
              {settingPath && (
                <button
                  className="btn btn-ghost"
                  onClick={() => setSettingPath(false)}
                >
                  {t("downloadModal.cancel")}
                </button>
              )}
            </div>
            {onOpenSettings && (
              <div style={{ marginTop: 14, textAlign: "center" }}>
                <button
                  className="btn btn-ghost"
                  style={{ fontSize: 12, color: "var(--text3)" }}
                  onClick={() => {
                    onClose();
                    onOpenSettings("downloads");
                  }}
                >
                  <SettingsIcon /> {t("downloadModal.openSettings")}
                </button>
              </div>
            )}
          </div>
        </div>
      </div>
    );
  }

  // ── Main modal ─────────────────────────────────────────────────────────────
  return (
    <>
      <div className="modal-backdrop" onClick={onClose}>
        <div className="download-modal" onClick={(e) => e.stopPropagation()}>
          <div className="download-modal-header">
            <span style={{ display: "flex", alignItems: "center", gap: 8 }}>
              <DownloadIcon /> {t("downloadModal.title")}
            </span>
            <button className="icon-btn" onClick={onClose}>
              <CloseIcon />
            </button>
          </div>

          {!streamUrl && (resolving || (!resolveNote && !streamTimedOut)) && (
            <div className="download-waiting">
              <div
                className="spinner"
                style={{ width: 24, height: 24, borderWidth: 2 }}
              />
              {t("downloadModal.waitingForStream")}
            </div>
          )}

          {!streamUrl && !resolving && (resolveNote || streamTimedOut) && (
            <div className="download-waiting">
              <div>{resolveNote || t("downloadModal.noStream")}</div>
              {resolve && (
                <button
                  className="btn btn-secondary"
                  style={{ fontSize: 13 }}
                  onClick={() => {
                    setStreamTimedOut(false);
                    setOwnStream(null);
                    resolveStream();
                  }}
                >
                  {t("downloadModal.retry")}
                </button>
              )}
            </div>
          )}

          {streamUrl && (
            <>
              <div className="download-url-block">
                <div className="download-url-label">
                  {t("downloadModal.streamUrlFound")}
                </div>
                <code className="download-url-code">{streamUrl}</code>
              </div>

              {/* ── Open in external player ───────────────────────────────── */}
              {isElectron && (
                <div
                  style={{
                    padding: "12px 20px",
                    borderBottom: "1px solid var(--border)",
                    display: "flex",
                    alignItems: "center",
                    gap: 10,
                    flexWrap: "wrap",
                  }}
                >
                  <button
                    className="btn btn-secondary"
                    onClick={handleOpenExternal}
                    title={t("downloadModal.playExternalTitle")}
                  >
                    {t("downloadModal.openExternal")}
                  </button>
                  {externalStatus && (
                    <span
                      style={{
                        fontSize: 12,
                        color: externalStatus.ok
                          ? "var(--text3)"
                          : "var(--red)",
                      }}
                    >
                      {externalStatus.text}
                    </span>
                  )}
                </div>
              )}

              {/* ── Subtitle section ──────────────────────────────────────── */}
              <div
                style={{
                  padding: "12px 20px",
                  borderBottom: "1px solid var(--border)",
                  background: "rgba(255,255,255,0.02)",
                }}
              >
                <div
                  style={{
                    display: "flex",
                    alignItems: "center",
                    gap: 10,
                    marginBottom: subEnabled ? 8 : 0,
                  }}
                >
                  <span
                    style={{
                      fontSize: 13,
                      fontWeight: 600,
                      display: "flex",
                      alignItems: "center",
                      gap: 6,
                    }}
                  >
                    <SubtitlesIcon size={14} /> {t("downloadModal.subtitles")}
                  </span>
                  <div style={{ flex: 1 }} />
                  {/* Toggle */}
                  <button
                    onClick={() => {
                      const next = !subEnabled;
                      setSubEnabled(next);
                      storage.set(STORAGE_KEYS.SUBTITLE_ENABLED, next ? 1 : 0);
                      if (next && canSearchOS) {
                        if (wyzieApiKey || subdlApiKey) {
                          if (!subResults) searchSubtitles(defaultLang);
                        }
                      }
                    }}
                    title={
                      subEnabled
                        ? t("downloadModal.disableSubtitleDownload")
                        : t("downloadModal.enableSubtitleDownload")
                    }
                    style={{
                      width: 36,
                      height: 20,
                      borderRadius: 10,
                      border: "1px solid var(--border)",
                      cursor: "pointer",
                      background: subEnabled ? "var(--red)" : "var(--surface2)",
                      position: "relative",
                      transition: "background 0.2s",
                      flexShrink: 0,
                      outline: "none",
                    }}
                  >
                    <span
                      style={{
                        position: "absolute",
                        top: 2,
                        left: subEnabled ? 18 : 2,
                        width: 14,
                        height: 14,
                        borderRadius: "50%",
                        background: "#fff",
                        transition: "left 0.2s",
                      }}
                    />
                  </button>
                </div>

                {subEnabled && (
                  <>
                    {!canSearchOS && (
                      <div style={{ fontSize: 12, color: "var(--text3)" }}>
                        {t("downloadModal.noTmdbId")}
                      </div>
                    )}
                    {canSearchOS &&
                      !wyzieApiKey &&
                      !subdlApiKey &&
                      wyzieApiKey !== null && (
                        <div
                          style={{
                            fontSize: 12,
                            color: "var(--text2)",
                            background: "var(--surface2)",
                            border: "1px solid var(--border)",
                            borderRadius: 8,
                            padding: "10px 12px",
                            display: "flex",
                            flexDirection: "column",
                            gap: 6,
                          }}
                        >
                          <span>
                            <span
                              style={{ color: "var(--red)", fontWeight: 600 }}
                            >
                              {t("downloadModal.noApiKeySet")}
                            </span>{" "}
                            {t("downloadModal.addApiKeyHint")}
                          </span>
                          {onOpenSettings && (
                            <button
                              className="btn btn-ghost"
                              style={{
                                alignSelf: "flex-start",
                                padding: "2px 8px",
                                fontSize: 11,
                              }}
                              onClick={() => {
                                onClose();
                                onOpenSettings("subtitles");
                              }}
                            >
                              <SettingsIcon /> {t("downloadModal.openSettingsSubtitles")}
                            </button>
                          )}
                        </div>
                      )}
                    {subSearching && (
                      <div
                        style={{
                          display: "flex",
                          alignItems: "center",
                          gap: 8,
                          fontSize: 12,
                          color: "var(--text3)",
                        }}
                      >
                        <div
                          className="spinner"
                          style={{ width: 12, height: 12, borderWidth: 1.5 }}
                        />
                        {t("downloadModal.searchingFor", {
                          lang: LANG_LABEL[defaultLang] || defaultLang,
                        })}
                      </div>
                    )}
                    {subSearchError && !subSearching && (
                      <div
                        style={{
                          fontSize: 12,
                          color: "var(--red)",
                          display: "flex",
                          gap: 8,
                          alignItems: "center",
                          flexWrap: "wrap",
                        }}
                      >
                        ⚠ {subSearchError}
                        <button
                          className="btn btn-ghost"
                          style={{ padding: "2px 8px", fontSize: 11 }}
                          onClick={() => searchSubtitles(defaultLang)}
                        >
                          {t("downloadModal.retry")}
                        </button>
                        {onOpenSettings && (
                          <button
                            className="btn btn-ghost"
                            style={{ padding: "2px 8px", fontSize: 11 }}
                            onClick={() => {
                              onClose();
                              onOpenSettings("subtitles");
                            }}
                          >
                            {t("downloadModal.openSettings")}
                          </button>
                        )}
                      </div>
                    )}
                    {canSearchOS &&
                      !subSearching &&
                      subResults !== null &&
                      !subSearchError && (
                        <div
                          style={{
                            display: "flex",
                            flexDirection: "column",
                            gap: 6,
                            width: "100%",
                          }}
                        >
                          {selectedSubs.length > 0 ? (
                            <>
                              {selectedSubs.map((sub) => (
                                <div
                                  key={sub.file_id}
                                  style={{
                                    display: "flex",
                                    alignItems: "center",
                                    gap: 6,
                                    background: "rgba(255,255,255,0.03)",
                                    border: "1px solid var(--border)",
                                    borderRadius: 6,
                                    padding: "4px 8px",
                                  }}
                                >
                                  <span
                                    style={{
                                      fontSize: 10,
                                      fontWeight: 700,
                                      padding: "1px 5px",
                                      borderRadius: 3,
                                      background: "rgba(99,202,183,0.15)",
                                      color: "#63cab7",
                                      border: "1px solid rgba(99,202,183,0.3)",
                                      textTransform: "uppercase",
                                      flexShrink: 0,
                                    }}
                                  >
                                    {sub.language}
                                  </span>
                                  <span style={sourceBadgeStyle(sub)}>
                                    {sourceBadgeLabel(sub)}
                                  </span>
                                  <span
                                    style={{
                                      fontSize: 12,
                                      color: "var(--text2)",
                                      flex: 1,
                                      overflow: "hidden",
                                      textOverflow: "ellipsis",
                                      whiteSpace: "nowrap",
                                      minWidth: 0,
                                    }}
                                  >
                                    {sub.release ||
                                      sub.file_name ||
                                      t("downloadModal.subtitleFallbackName", {
                                        lang: sub.language.toUpperCase(),
                                      })}
                                  </span>
                                  <button
                                    className="btn btn-ghost"
                                    style={{
                                      padding: "1px 6px",
                                      fontSize: 11,
                                      flexShrink: 0,
                                      color: "var(--text3)",
                                    }}
                                    onClick={() =>
                                      setSelectedSubs((prev) =>
                                        prev.filter(
                                          (s) => s.file_id !== sub.file_id,
                                        ),
                                      )
                                    }
                                    title={t("downloadModal.remove")}
                                  >
                                    ✕
                                  </button>
                                </div>
                              ))}
                            </>
                          ) : (
                            <span
                              style={{ fontSize: 12, color: "var(--text3)" }}
                            >
                              {t("downloadModal.noSubtitlesFoundFor", {
                                lang: LANG_LABEL[defaultLang] || defaultLang,
                              })}
                            </span>
                          )}
                          <div
                            style={{ display: "flex", gap: 8, marginTop: 2 }}
                          >
                            <button
                              className="btn btn-ghost"
                              style={{ padding: "3px 10px", fontSize: 11 }}
                              onClick={() => setShowBrowser(true)}
                            >
                              {selectedSubs.length > 0
                                ? t("downloadModal.addChange")
                                : t("downloadModal.browse")}
                            </button>
                            {selectedSubs.length > 0 && (
                              <button
                                className="btn btn-ghost"
                                style={{
                                  padding: "3px 8px",
                                  fontSize: 11,
                                  color: "var(--text3)",
                                }}
                                onClick={() => setSelectedSubs([])}
                                title={t("downloadModal.clearAll")}
                              >
                                {t("downloadModal.clearAll")}
                              </button>
                            )}
                          </div>
                        </div>
                      )}
                    {canSearchOS &&
                      !subSearching &&
                      subResults === null &&
                      !subSearchError && (
                        <div
                          style={{
                            display: "flex",
                            gap: 8,
                            alignItems: "center",
                          }}
                        >
                          <span style={{ fontSize: 12, color: "var(--text3)" }}>
                            {t("downloadModal.notSearchedYet")}
                          </span>
                          <button
                            className="btn btn-ghost"
                            style={{ padding: "3px 10px", fontSize: 11 }}
                            onClick={() => searchSubtitles(defaultLang)}
                          >
                            {t("downloadModal.search")}
                          </button>
                        </div>
                      )}
                    {!subdlApiKey && (
                      <div
                        style={{
                          marginTop: 5,
                          fontSize: 11,
                          color: "var(--text3)",
                        }}
                      >
                        {t("downloadModal.subdlKeyTip")}
                      </div>
                    )}
                  </>
                )}
              </div>

              {/* ── Built-in downloader ─────────────────────────────────────── */}
              <div className="download-ready">
                <div className="download-found-badge">
                  {t("downloadModal.engine.builtin")}
                </div>
                {startControls}
              </div>
            </>
          )}
        </div>
      </div>
      {showBrowser && (
        <SubtitleBrowser
          tmdbId={tmdbId}
          mediaType={mediaType}
          season={season}
          episode={episode}
          subdlApiKey={subdlApiKey}
          wyzieApiKey={wyzieApiKey || ""}
          selectedSubs={selectedSubs}
          setSelectedSubs={setSelectedSubs}
          onClose={() => setShowBrowser(false)}
          defaultLang={defaultLang}
        />
      )}
    </>
  );
}
