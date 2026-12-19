import { useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { imgUrl, tmdbFetch } from "../utils/api";
import { sourceResolver } from "../utils/playerSources.mjs";
import { CloseIcon, DownloadIcon, SubtitlesIcon, TrashIcon } from "./Icons";

const parseSize = (value) => {
  const match = String(value || "").match(/([\d.]+)\s*(GB|MB|KB|B)/i);
  if (!match) return 0;
  const amount = Number(match[1]);
  const unit = match[2].toUpperCase();
  return amount * { B: 1, KB: 1e3, MB: 1e6, GB: 1e9 }[unit];
};

const formatBytes = (bytes) => {
  if (!bytes) return "—";
  if (bytes >= 1e9) return `${(bytes / 1e9).toFixed(2)} GB`;
  if (bytes >= 1e6) return `${(bytes / 1e6).toFixed(1)} MB`;
  return `${Math.round(bytes / 1e3)} KB`;
};

/** Every series in the library, grouped from the download entries. */
function useSeries(downloads) {
  return useMemo(() => {
    const map = new Map();
    for (const entry of downloads) {
      if (entry.mediaType !== "tv" || entry.season == null) continue;
      const key = String(entry.tmdbId || entry.mediaId || entry.seriesName || entry.name);
      if (!map.has(key)) {
        map.set(key, {
          key,
          tmdbId: entry.tmdbId || entry.mediaId || null,
          name:
            entry.seriesName ||
            String(entry.name || "").replace(/\s+S\d+\s+E\d+.*$/i, ""),
          posterPath: entry.posterPath || null,
          sourceId: entry.sourceId || null,
          seasons: new Map(),
        });
      }
      const item = map.get(key);
      if (!item.sourceId && entry.sourceId) item.sourceId = entry.sourceId;
      if (!item.posterPath && entry.posterPath) item.posterPath = entry.posterPath;
      const season = Number(entry.season);
      if (!item.seasons.has(season)) item.seasons.set(season, []);
      item.seasons.get(season).push(entry);
    }
    return [...map.values()].map((item) => {
      const seasons = [...item.seasons.entries()]
        .sort((a, b) => a[0] - b[0])
        .map(([number, entries]) => ({
          number,
          entries: [...entries].sort((a, b) => Number(a.episode) - Number(b.episode)),
        }));
      const all = seasons.flatMap((season) => season.entries);
      return {
        ...item,
        seasons,
        episodes: all.length,
        size: all.reduce((sum, entry) => sum + parseSize(entry.size), 0),
      };
    });
  }, [downloads]);
}

/**
 * The series in the library: one card each, in the same card language as the
 * rest of the page. A card opens the series, where every episode shows its
 * file, its size, whether a subtitle came with it, and what can still be added.
 */
export default function SeriesCards({
  downloads,
  apiKey,
  downloadPath,
  onOpenSubtitles,
  onDelete,
  onQueued,
}) {
  const { t } = useTranslation();
  const series = useSeries(downloads);
  const [openKey, setOpenKey] = useState(null);
  const [picker, setPicker] = useState(null);
  const [note, setNote] = useState(null);

  const open = series.find((item) => item.key === openKey) || null;

  const openPicker = async (item, season) => {
    setNote(null);
    if (!apiKey || !item.tmdbId) {
      setNote(t("seriesCards.noMetadata"));
      return;
    }
    try {
      const data = await tmdbFetch(`/tv/${item.tmdbId}/season/${season}`, apiKey);
      const have = new Set(
        item.seasons
          .find((entry) => entry.number === season)
          ?.entries.filter((entry) => entry.status === "completed")
          .map((entry) => Number(entry.episode)) || [],
      );
      const missing = (data?.episodes || [])
        .map((episode) => Number(episode.episode_number))
        .filter((number) => Number.isInteger(number) && number > 0 && !have.has(number));
      setPicker({
        seriesName: item.name,
        tmdbId: item.tmdbId,
        season,
        episodes: missing,
        chosen: new Set(missing),
        sourceId: item.sourceId || "akwam",
      });
    } catch (error) {
      setNote(error?.message || t("seriesCards.noMetadata"));
    }
  };

  const queueMissing = async () => {
    if (!picker) return;
    const episodes = picker.episodes.filter((number) => picker.chosen.has(number));
    if (!episodes.length) return;
    const res = await window.electron.startSeasonDownload({
      sourceId: picker.sourceId,
      resolver: sourceResolver(picker.sourceId) || "arabic",
      tmdbId: picker.tmdbId,
      mediaId: picker.tmdbId,
      title: picker.seriesName,
      seriesName: picker.seriesName,
      season: picker.season,
      episodes,
      downloadPath,
      paused: true,
    });
    if (res?.ok) {
      setPicker(null);
      onQueued?.(episodes.length);
    } else {
      setNote(res?.error || t("seriesCards.queueFailed"));
    }
  };

  if (!series.length) return null;

  return (
    <div className="dl-page__section">
      <div className="settings-section-title dl-section-title">
        {t("seriesCards.title")}
      </div>
      {note && <div className="download-error">{note}</div>}

      <div className="dl-page__list">
        {series.map((item) => (
          <button
            key={item.key}
            type="button"
            className="dl-card dl-series-card"
            onClick={() => setOpenKey(item.key)}
          >
            <div className="dl-card__header">
              {item.posterPath && (
                <img
                  className="dl-card__poster"
                  src={imgUrl(item.posterPath, "w154")}
                  alt=""
                  loading="lazy"
                />
              )}
              <div className="dl-card__info">
                <div className="dl-card__name">{item.name}</div>
                <div className="dl-card__meta">
                  <span>
                    {t("seriesCards.summary", {
                      episodes: item.episodes,
                      size: (item.size / 1e9).toFixed(2),
                    })}
                  </span>
                </div>
              </div>
              <div className="dl-card__right">
                <span className="dl-card__pct">›</span>
              </div>
            </div>
          </button>
        ))}
      </div>

      {open && (
        <div className="modal-backdrop" onClick={() => setOpenKey(null)}>
          <div className="download-modal" onClick={(event) => event.stopPropagation()}>
            <div className="download-modal-header">
              <span style={{ display: "flex", alignItems: "center", gap: 8 }}>
                {open.name}
              </span>
              <button className="icon-btn" onClick={() => setOpenKey(null)}>
                <CloseIcon />
              </button>
            </div>

            <div style={{ padding: "14px 20px", display: "grid", gap: 14 }}>
              {open.seasons.map((season) => (
                <div key={season.number}>
                  <div className="dl-series__season-head">
                    <span className="settings-section-title">
                      {t("tv.episodes.season", { number: season.number })}
                    </span>
                    <button
                      className="btn btn-ghost"
                      style={{ fontSize: 12, padding: "2px 10px" }}
                      onClick={() => openPicker(open, season.number)}
                    >
                      <DownloadIcon /> {t("seriesCards.addEpisodes")}
                    </button>
                  </div>

                  {season.entries.map((entry) => (
                    <div key={entry.id} className="dl-series__episode">
                      <span className="dl-series__episode-num">
                        {t("seriesCards.episode", { number: entry.episode })}
                      </span>
                      <span className="dl-series__episode-size">
                        {entry.size || formatBytes(parseSize(entry.size))}
                      </span>
                      <span
                        className="dl-series__episode-sub"
                        title={
                          entry.subtitlePaths?.length
                            ? entry.subtitlePaths.map((sub) => sub.lang).join(", ")
                            : t("seriesCards.noSubtitle")
                        }
                      >
                        {entry.subtitlePaths?.length ? <SubtitlesIcon size={13} /> : ""}
                      </span>
                      <span className="dl-series__episode-path" title={entry.filePath || ""}>
                        {entry.filePath || entry.lastMessage || ""}
                      </span>
                      <span className="dl-series__episode-actions">
                        {entry.filePath && (
                          <button
                            className="icon-btn"
                            title={t("downloads.showInFolder")}
                            onClick={() => window.electron.showInFolder(entry.filePath)}
                          >
                            📁
                          </button>
                        )}
                        {entry.tmdbId && onOpenSubtitles && (
                          <button
                            className="icon-btn"
                            title={t("seriesCards.subtitles")}
                            onClick={() => onOpenSubtitles(entry)}
                          >
                            <SubtitlesIcon size={14} />
                          </button>
                        )}
                        {onDelete && (
                          <button
                            className="icon-btn"
                            title={t("downloads.remove")}
                            onClick={() => onDelete(entry)}
                          >
                            <TrashIcon />
                          </button>
                        )}
                      </span>
                    </div>
                  ))}

                  {picker?.season === season.number && (
                    <div className="dl-series__picker">
                      {picker.episodes.length === 0 ? (
                        <span>{t("seriesCards.nothingMissing")}</span>
                      ) : (
                        <>
                          <div className="dl-series__picker-list">
                            {picker.episodes.map((number) => (
                              <label key={number} className="dl-series__pick">
                                <input
                                  type="checkbox"
                                  checked={picker.chosen.has(number)}
                                  onChange={() =>
                                    setPicker((current) => {
                                      const chosen = new Set(current.chosen);
                                      if (chosen.has(number)) chosen.delete(number);
                                      else chosen.add(number);
                                      return { ...current, chosen };
                                    })
                                  }
                                />
                                {number}
                              </label>
                            ))}
                          </div>
                          <button className="btn btn-primary" onClick={queueMissing}>
                            {t("seriesCards.queue")}
                          </button>
                        </>
                      )}
                      <button className="btn btn-ghost" onClick={() => setPicker(null)}>
                        {t("downloadModal.cancel")}
                      </button>
                    </div>
                  )}
                </div>
              ))}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
