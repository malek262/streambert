import { useEffect, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { CloseIcon, DownloadIcon } from "./Icons";
import { storage } from "../utils/storage";
import { fetchArabicTitles } from "../utils/api";
import {
  getGroupedSources,
  sourceIsDisabled,
  sourceIsTitleResolved,
  sourceNoDownload,
  sourceResolver,
} from "../utils/playerSources.mjs";

/**
 * Queues a whole season: every episode is resolved and downloaded one after
 * the other by the main process, into one folder per series and season.
 * Only the sources the main process can resolve on its own are offered.
 */
// Fastest first, from the measured resolves: Akwam answers with a direct MP4,
// Cinemana through its own proxy, the rest need one or two more hops. FaselHD
// is left out: it hides its stream in a player page and cannot be downloaded.
const FALLBACK_ORDER = [
  "akwam",
  "cinemana",
  "wecima",
  "mycima",
  "alooytv",
  "shahid4u",
  "lodynet",
  "embedwaveNative",
];

const selectStyle = {
  padding: "6px 8px",
  borderRadius: 6,
  border: "1px solid var(--border)",
  background: "var(--surface2)",
  color: "var(--text)",
  fontSize: 13,
};

export default function SeasonDownloadModal({
  onClose,
  item,
  season,
  episodes,
  apiKey,
  defaultSourceId,
  onStarted,
  onNotify,
  onViewDownloads,
}) {
  const { t } = useTranslation();
  const [downloadPath, setDownloadPath] = useState(
    () => storage.get("downloadPath") || "",
  );
  const [sourceId, setSourceId] = useState("");
  const [quality, setQuality] = useState("best");
  const [subtitles, setSubtitles] = useState(true);
  const [originalAudioOnly, setOriginalAudioOnly] = useState(true);
  const [tryOthers, setTryOthers] = useState(true);
  const [selected, setSelected] = useState(() => new Set());
  const [status, setStatus] = useState(null);

  const groups = useMemo(
    () =>
      getGroupedSources({ type: "tv" })
        .map((group) => ({
          ...group,
          sources: group.sources.filter(
            (source) =>
              sourceIsTitleResolved(source.id) &&
              !sourceNoDownload(source.id) &&
              !sourceIsDisabled(source.id),
          ),
        }))
        .filter((group) => group.sources.length > 0),
    [],
  );

  useEffect(() => {
    if (sourceId) return;
    const usable = groups.flatMap((group) => group.sources);
    const preferred = usable.find((source) => source.id === defaultSourceId);
    setSourceId((preferred || usable[0])?.id || "");
  }, [groups, defaultSourceId, sourceId]);

  const numbers = useMemo(
    () =>
      (episodes || [])
        .map((episode) => Number(episode?.episode_number))
        .filter((number) => Number.isInteger(number) && number > 0),
    [episodes],
  );

  useEffect(() => {
    setSelected(new Set(numbers));
  }, [numbers]);

  // The other servers, in the order an episode is looked for on them.
  const fallbacks = useMemo(() => {
    if (!tryOthers) return [];
    const usable = groups
      .flatMap((group) => group.sources)
      .map((source) => ({ sourceId: source.id, resolver: sourceResolver(source.id) }));
    const known = FALLBACK_ORDER.map((id) => usable.find((item) => item.sourceId === id)).filter(Boolean);
    const rest = usable.filter((item) => !FALLBACK_ORDER.includes(item.sourceId));
    return [...known, ...rest].filter((item) => item.sourceId !== sourceId);
  }, [groups, sourceId, tryOthers]);

  const resolver = sourceResolver(sourceId);
  const isForeign = resolver === "embedwave";
  const seriesName = item?.name || item?.title || "Series";

  const pickFolder = async () => {
    const folder = await window.electron.pickFolder();
    if (!folder) return;
    setDownloadPath(folder);
    storage.set("downloadPath", folder);
  };

  const toggle = (number) => {
    setSelected((previous) => {
      const next = new Set(previous);
      if (next.has(number)) next.delete(number);
      else next.add(number);
      return next;
    });
  };

  const start = async (paused = false) => {
    if (!downloadPath) {
      setStatus(t("seasonDownload.pickFolderFirst"));
      return;
    }
    if (!sourceId) {
      setStatus(t("seasonDownload.noSource"));
      return;
    }
    const chosen = numbers.filter((number) => selected.has(number));
    if (!chosen.length) {
      setStatus(t("seasonDownload.noEpisodes"));
      return;
    }
    setStatus("starting");
    try {
      // These providers index a show under the name its own audience uses.
      const altTitles =
        resolver === "arabic" && item?.id != null && apiKey
          ? await fetchArabicTitles("tv", item.id, apiKey).catch(() => [])
          : [];
      const res = await window.electron.startSeasonDownload({
        sourceId,
        resolver,
        tmdbId: item?.id,
        mediaId: item?.id,
        title: seriesName,
        originalTitle: item?.original_name || seriesName,
        altTitles,
        year: (item?.first_air_date || "").slice(0, 4) || null,
        season,
        episodes: chosen,
        fallbacks,
        downloadPath,
        quality: quality === "best" ? null : Number(quality),
        subtitles,
        subtitleLang: "ar",
        originalAudioOnly: isForeign ? originalAudioOnly : false,
        posterPath: item?.poster_path || null,
        paused,
      });
      if (!res?.ok) {
        setStatus(res?.error || t("seasonDownload.failed"));
        return;
      }
      onStarted?.(res);
      onNotify?.(
        paused
          ? t("seasonDownload.parked", { count: chosen.length })
          : t("seasonDownload.queued", { count: chosen.length }),
      );
      onClose();
      onViewDownloads?.();
    } catch (error) {
      setStatus(error?.message || t("seasonDownload.failed"));
    }
  };

  if (!downloadPath) {
    return (
      <div className="modal-backdrop" onClick={onClose}>
        <div className="download-modal" onClick={(event) => event.stopPropagation()}>
          <div className="download-modal-header">
            <span style={{ display: "flex", alignItems: "center", gap: 8 }}>
              <DownloadIcon /> {t("seasonDownload.title")}
            </span>
            <button className="icon-btn" onClick={onClose}>
              <CloseIcon />
            </button>
          </div>
          <div className="download-instructions">
            <div className="download-instructions-title">
              {t("downloadModal.setFolder.title")}
            </div>
            <div className="download-folder-row">
              <button className="btn btn-secondary" onClick={pickFolder}>
                {t("downloadModal.setFolder.browse")}
              </button>
            </div>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="download-modal" onClick={(event) => event.stopPropagation()}>
        <div className="download-modal-header">
          <span style={{ display: "flex", alignItems: "center", gap: 8 }}>
            <DownloadIcon /> {t("seasonDownload.title")}
          </span>
          <button className="icon-btn" onClick={onClose}>
            <CloseIcon />
          </button>
        </div>

        <div style={{ padding: "14px 20px", display: "grid", gap: 12 }}>
          <div style={{ fontSize: 13, color: "var(--text2)" }}>
            {seriesName} · {t("tv.episodes.season", { number: season })}
          </div>

          <label style={{ display: "grid", gap: 4, fontSize: 12, color: "var(--text2)" }}>
            {t("seasonDownload.source")}
            <select
              style={selectStyle}
              value={sourceId}
              onChange={(event) => setSourceId(event.target.value)}
            >
              {groups.map((group) => (
                <optgroup key={group.id} label={t(`sources.groups.${group.id}`, group.label)}>
                  {group.sources.map((source) => (
                    <option key={source.id} value={source.id}>
                      {source.label}
                      {source.note ? ` — ${source.note}` : ""}
                    </option>
                  ))}
                </optgroup>
              ))}
            </select>
          </label>

          <label style={{ display: "grid", gap: 4, fontSize: 12 }}>
            {t("seasonDownload.quality")}
            <select
              style={selectStyle}
              value={quality}
              onChange={(event) => setQuality(event.target.value)}
            >
              <option value="best">{t("seasonDownload.qualityBest")}</option>
              <option value="1080">1080p</option>
              <option value="720">720p</option>
            </select>
          </label>

          <label style={{ display: "flex", gap: 8, alignItems: "center", fontSize: 12 }}>
            <input
              type="checkbox"
              checked={subtitles}
              onChange={(event) => setSubtitles(event.target.checked)}
            />
            {t("seasonDownload.subtitles")}
          </label>

          <label style={{ display: "flex", gap: 8, alignItems: "center", fontSize: 12 }}>
            <input
              type="checkbox"
              checked={tryOthers}
              onChange={(event) => setTryOthers(event.target.checked)}
            />
            {t("seasonDownload.tryOthers")}
          </label>

          {isForeign && (
            <label style={{ display: "flex", gap: 8, alignItems: "center", fontSize: 12 }}>
              <input
                type="checkbox"
                checked={originalAudioOnly}
                onChange={(event) => setOriginalAudioOnly(event.target.checked)}
              />
              {t("seasonDownload.originalAudioOnly")}
            </label>
          )}

          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
            <span style={{ fontSize: 12, color: "var(--text3)" }}>
              {t("seasonDownload.episodesSelected", { count: selected.size })}
            </span>
            <button
              className="btn btn-ghost"
              style={{ fontSize: 12, padding: "2px 8px" }}
              onClick={() =>
                setSelected((previous) =>
                  previous.size === numbers.length ? new Set() : new Set(numbers),
                )
              }
            >
              {selected.size === numbers.length
                ? t("seasonDownload.selectNone")
                : t("seasonDownload.selectAll")}
            </button>
          </div>

          <div
            style={{
              display: "flex",
              flexWrap: "wrap",
              gap: 6,
              maxHeight: 160,
              overflowY: "auto",
            }}
          >
            {numbers.map((number) => (
              <button
                key={number}
                type="button"
                className={`btn ${selected.has(number) ? "btn-secondary" : "btn-ghost"}`}
                style={{ padding: "3px 10px", fontSize: 12, minWidth: 42 }}
                onClick={() => toggle(number)}
              >
                {number}
              </button>
            ))}
          </div>

          <div style={{ fontSize: 11, color: "var(--text3)" }}>
            {t("seasonDownload.note")}
          </div>

          {status && status !== "starting" && <div className="download-error">{status}</div>}

          <div style={{ display: "flex", gap: 10 }}>
            <button
              className="btn btn-primary"
              style={{ flex: 1, justifyContent: "center" }}
              onClick={() => start(false)}
              disabled={status === "starting"}
            >
              <DownloadIcon />
              {status === "starting"
                ? t("downloadModal.ready.startingEllipsis")
                : t("seasonDownload.start")}
            </button>
            <button
              className="btn btn-secondary"
              style={{ justifyContent: "center" }}
              onClick={() => start(true)}
              disabled={status === "starting"}
              title={t("seasonDownload.parkTitle")}
            >
              {t("seasonDownload.park")}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
