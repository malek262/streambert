import { useEffect, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import MediaCard from "./MediaCard";
import { tmdbFetch } from "../utils/api";
import {
  formatBytes,
  groupSeries,
  jobState,
  jobsOfSeries,
  missingEpisodes,
} from "../utils/downloadSeries.mjs";
import useSeasonJobs from "../utils/useSeasonJobs";

/**
 * How many episodes the seasons on disk have, and how many are still missing,
 * per series. The badge is an extra: when the episode lists cannot be read,
 * the cards simply carry no badge.
 */
function useSeasonTotals(items, apiKey, queueJobs) {
  const [totals, setTotals] = useState({});

  useEffect(() => {
    if (!apiKey) return undefined;
    let cancelled = false;
    (async () => {
      const next = {};
      for (const item of items.slice(0, 12)) {
        if (!item.tmdbId) continue;
        const queued = new Set();
        for (const job of jobsOfSeries(queueJobs, item)) {
          for (const episode of job.episodes || []) {
            queued.add(`${job.season}:${episode}`);
          }
        }
        let total = 0;
        let missing = 0;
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
            total += list.length;
            missing += missingEpisodes(list, season.entries).filter(
              (episode) => !queued.has(`${season.number}:${episode.number}`),
            ).length;
          }
        } catch {
          continue;
        }
        next[item.key] = { total, missing };
      }
      if (!cancelled) setTotals(next);
    })();
    return () => {
      cancelled = true;
    };
  }, [apiKey, items, queueJobs]);

  return totals;
}

/**
 * The series in the library: one poster card each, in the same card language
 * as Home and Library. A card opens the series page, where every episode shows
 * its file, its size, its subtitle and what can still be added.
 */
export default function SeriesCards({ downloads, apiKey, onOpen }) {
  const { t } = useTranslation();
  const series = useMemo(() => groupSeries(downloads), [downloads]);
  const jobs = useSeasonJobs();
  const totals = useSeasonTotals(series, apiKey, jobs);

  if (!series.length) return null;

  return (
    <div className="dl-page__section">
      <div className="settings-section-title dl-section-title">
        {t("seriesCards.title")}
        <span className="library-tab__count">{series.length}</span>
      </div>
      <div className="dl-series-grid">
        {series.map((item) => {
          const known = totals[item.key];
          const downloading = item.entries.filter(
            (entry) => entry.status === "downloading",
          ).length;
          const paused = item.entries.filter(
            (entry) => entry.status === "paused",
          ).length;
          const job = jobsOfSeries(jobs, item)[0] || null;
          // A job that is running counts the episodes it still has to fetch,
          // so the badge never says that nothing is coming.
          const inJob =
            job?.status === "running"
              ? Math.max(
                  0,
                  (job.progress?.total || 0) -
                    (job.progress?.completed || 0) -
                    (job.progress?.failed || 0),
                )
              : 0;
          const live = downloading + inJob;
          const state =
            live > 0 || job?.status === "running"
              ? "live"
              : paused > 0
                ? "paused"
                : job
                  ? "info"
                  : "idle";
          return (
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
                  known
                    ? t("seriesCards.episodeProgress", {
                        done: item.onDiskCount,
                        total: known.total,
                      })
                    : t("seriesCards.episodeCount", { count: item.onDiskCount }),
                  formatBytes(item.size),
                ]
                  .filter(Boolean)
                  .join(" · ")}
              />
              <span className={`dl-series-card__state dl-series-card__state--${state}`}>
                {t(
                  state === "live"
                    ? "seriesCards.liveCount"
                    : state === "paused"
                      ? "seriesCards.pausedCount"
                      : state === "idle"
                        ? "seriesCards.idle"
                        : `seasonQueue.state.${jobState(job)}`,
                  { count: state === "live" ? Math.max(1, live) : paused },
                )}
              </span>
              {known?.missing > 0 && (
                <span className="dl-series-card__badge">
                  {t("seriesCards.missing", { count: known.missing })}
                </span>
              )}
            </div>
          );
        })}
      </div>
    </div>
  );
}
