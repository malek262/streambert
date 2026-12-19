import { useEffect, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import MediaCard from "./MediaCard";
import { tmdbFetch } from "../utils/api";
import {
  formatBytes,
  groupSeries,
  missingEpisodes,
} from "../utils/downloadSeries.mjs";

/**
 * How many episodes of the seasons on disk are still missing, per series. The
 * badge is an extra: when the episode lists cannot be read, the cards simply
 * carry no badge.
 */
function useMissingCounts(items, apiKey) {
  const [counts, setCounts] = useState({});

  useEffect(() => {
    if (!apiKey) return undefined;
    let cancelled = false;
    (async () => {
      const next = {};
      for (const item of items.slice(0, 12)) {
        if (!item.tmdbId) continue;
        let total = 0;
        try {
          for (const season of item.seasons) {
            const data = await tmdbFetch(
              `/tv/${item.tmdbId}/season/${season.number}`,
              apiKey,
            );
            const list = (data?.episodes || [])
              .map((episode) => ({ number: Number(episode.episode_number) }))
              .filter(
                (episode) =>
                  Number.isInteger(episode.number) && episode.number > 0,
              );
            total += missingEpisodes(list, season.entries).length;
          }
        } catch {
          continue;
        }
        next[item.key] = total;
      }
      if (!cancelled) setCounts(next);
    })();
    return () => {
      cancelled = true;
    };
  }, [apiKey, items]);

  return counts;
}

/**
 * The series in the library: one poster card each, in the same card language
 * as Home and Library. A card opens the series page, where every episode shows
 * its file, its size, its subtitle and what can still be added.
 */
export default function SeriesCards({ downloads, apiKey, onOpen }) {
  const { t } = useTranslation();
  const series = useMemo(() => groupSeries(downloads), [downloads]);
  const missing = useMissingCounts(series, apiKey);

  if (!series.length) return null;

  return (
    <div className="dl-page__section">
      <div className="settings-section-title dl-section-title">
        {t("seriesCards.title")}
        <span className="library-tab__count">{series.length}</span>
      </div>
      <div className="dl-series-grid">
        {series.map((item) => (
          <div className="dl-series-card" key={item.key}>
            <MediaCard
              item={{
                id: item.tmdbId || item.key,
                media_type: "tv",
                name: item.name,
                poster_path: item.posterPath,
              }}
              onClick={() => onOpen(item.key)}
              meta={[
                t("seriesCards.episodeCount", { count: item.onDiskCount }),
                formatBytes(item.size),
              ]
                .filter(Boolean)
                .join(" · ")}
            />
            {missing[item.key] > 0 && (
              <span className="dl-series-card__badge">
                {t("seriesCards.missing", { count: missing[item.key] })}
              </span>
            )}
          </div>
        ))}
      </div>
    </div>
  );
}
