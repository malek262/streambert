import { useCallback, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { tmdbFetch, imgUrl } from "../utils/api";
import { sourceResolver } from "../utils/playerSources.mjs";
import { DownloadIcon } from "./Icons";

const parseSize = (value) => {
  const match = String(value || "").match(/([\d.]+)\s*(GB|MB|KB|B)/i);
  if (!match) return 0;
  const amount = Number(match[1]);
  const unit = match[2].toUpperCase();
  return amount * { B: 1, KB: 1e3, MB: 1e6, GB: 1e9 }[unit];
};

/**
 * The series in the library, one card each: what is on disk, how big it is,
 * whether a subtitle came with it, and which episodes of a season are still
 * missing (those can be queued from here).
 */
export default function SeriesCards({ downloads, apiKey, downloadPath, onQueued }) {
  const { t } = useTranslation();
  const [open, setOpen] = useState(() => new Set());
  const [picker, setPicker] = useState(null); // { key, episodes, chosen, sourceId, resolver }
  const [note, setNote] = useState(null);

  const series = useMemo(() => {
    const map = new Map();
    for (const entry of downloads) {
      if (entry.mediaType !== "tv" || entry.season == null) continue;
      const key = String(entry.tmdbId || entry.mediaId || entry.seriesName || entry.name);
      if (!map.has(key)) {
        map.set(key, {
          key,
          tmdbId: entry.tmdbId || entry.mediaId || null,
          name: entry.seriesName || String(entry.name || "").replace(/\s+S\d+\s+E\d+.*$/i, ""),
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
          size: entries.reduce((sum, entry) => sum + parseSize(entry.size), 0),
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

  const toggle = (key) =>
    setOpen((previous) => {
      const next = new Set(previous);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });

  const openPicker = useCallback(
    async (item, season) => {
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
          key: `${item.key}:${season}`,
          seriesName: item.name,
          tmdbId: item.tmdbId,
          mediaId: item.tmdbId,
          season,
          episodes: missing,
          chosen: new Set(missing),
          sourceId: item.sourceId || "akwam",
        });
      } catch (error) {
        setNote(error?.message || t("seriesCards.noMetadata"));
      }
    },
    [apiKey, t],
  );

  const queueMissing = async () => {
    if (!picker) return;
    const episodes = picker.episodes.filter((number) => picker.chosen.has(number));
    if (!episodes.length) return;
    const res = await window.electron.startSeasonDownload({
      sourceId: picker.sourceId,
      resolver: sourceResolver(picker.sourceId) || "arabic",
      tmdbId: picker.tmdbId,
      mediaId: picker.mediaId,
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
    <div className="dl-series">
      <div className="dl-page__subtitle" style={{ marginBottom: 8 }}>
        {t("seriesCards.title")}
      </div>
      {note && <div className="download-error">{note}</div>}

      {series.map((item) => {
        const isOpen = open.has(item.key);
        return (
          <div key={item.key} className="dl-series__card">
            <button
              type="button"
              className="dl-series__head"
              onClick={() => toggle(item.key)}
              aria-expanded={isOpen}
            >
              {item.posterPath && (
                <img
                  className="dl-series__poster"
                  src={imgUrl(item.posterPath, "w154")}
                  alt=""
                  loading="lazy"
                />
              )}
              <span className="dl-series__name">{item.name}</span>
              <span className="dl-series__meta">
                {t("seriesCards.summary", {
                  episodes: item.episodes,
                  size: (item.size / 1e9).toFixed(2),
                })}
              </span>
            </button>

            {isOpen &&
              item.seasons.map((season) => (
                <div key={season.number} className="dl-series__season">
                  <div className="dl-series__season-head">
                    <span>{t("tv.episodes.season", { number: season.number })}</span>
                    <button
                      className="btn btn-ghost"
                      style={{ fontSize: 12, padding: "2px 10px" }}
                      onClick={() => openPicker(item, season.number)}
                    >
                      <DownloadIcon /> {t("seriesCards.addEpisodes")}
                    </button>
                  </div>
                  {season.entries.map((entry) => (
                    <div key={entry.id} className="dl-series__episode">
                      <span className="dl-series__episode-num">
                        {t("seriesCards.episode", { number: entry.episode })}
                      </span>
                      <span className="dl-series__episode-size">{entry.size || "—"}</span>
                      <span className="dl-series__episode-sub">
                        {entry.subtitlePaths?.length ? "✓" : ""}
                      </span>
                      <span className="dl-series__episode-status">
                        {entry.status !== "completed"
                          ? t(`downloads.status.${entry.status}`)
                          : ""}
                      </span>
                    </div>
                  ))}

                  {picker?.key === `${item.key}:${season.number}` && (
                    <div className="dl-series__picker">
                      {picker.episodes.length === 0 ? (
                        <div>{t("seriesCards.nothingMissing")}</div>
                      ) : (
                        <>
                          <div className="dl-series__picker-list">
                            {picker.episodes.map((number) => (
                              <label key={number} style={{ fontSize: 12 }}>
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
                          <button
                            className="btn btn-primary"
                            style={{ fontSize: 12, padding: "4px 12px" }}
                            onClick={queueMissing}
                          >
                            {t("seriesCards.queue")}
                          </button>
                        </>
                      )}
                      <button
                        className="btn btn-ghost"
                        style={{ fontSize: 12, padding: "4px 12px" }}
                        onClick={() => setPicker(null)}
                      >
                        {t("downloadModal.cancel")}
                      </button>
                    </div>
                  )}
                </div>
              ))}
          </div>
        );
      })}
    </div>
  );
}
