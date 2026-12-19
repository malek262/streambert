import { useCallback, useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { DownloadIcon } from "./Icons";

const toLocalInput = (timestamp) => {
  const date = new Date(timestamp);
  const pad = (value) => String(value).padStart(2, "0");
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(
    date.getHours(),
  )}:${pad(date.getMinutes())}`;
};

/**
 * The season queue: jobs waiting, running, scheduled or finished. A job can be
 * parked here without downloading, started by hand, or told to start at a
 * time; one whose time passed while the app was closed asks before it runs.
 */
export default function SeasonQueue() {
  const { t } = useTranslation();
  const [jobs, setJobs] = useState([]);
  const [missed, setMissed] = useState(null);
  const [scheduling, setScheduling] = useState(null); // job id
  const [when, setWhen] = useState("");
  const [error, setError] = useState(null);

  const refresh = useCallback(async () => {
    try {
      const list = await window.electron.listSeasonJobs();
      setJobs(Array.isArray(list) ? list : []);
    } catch {
      setJobs([]);
    }
  }, []);

  useEffect(() => {
    refresh();
    const offChanged = window.electron.onSeasonJobsChanged?.(refresh);
    const offMissed = window.electron.onSeasonJobMissed?.((job) => setMissed(job));
    return () => {
      offChanged?.();
      offMissed?.();
    };
  }, [refresh]);

  const run = async (action) => {
    setError(null);
    try {
      const res = await action();
      if (res && res.ok === false) setError(res.error || t("seasonQueue.failed"));
      await refresh();
    } catch (e) {
      setError(e?.message || t("seasonQueue.failed"));
    }
  };

  const openSchedule = (job) => {
    setScheduling(job.id);
    setWhen(toLocalInput(job.startAt || Date.now() + 3600_000));
  };

  const schedule = (job) => {
    const startAt = new Date(when).getTime();
    if (!Number.isFinite(startAt)) {
      setError(t("seasonQueue.pickTime"));
      return;
    }
    setScheduling(null);
    setMissed((current) => (current?.id === job.id ? null : current));
    run(() => window.electron.scheduleSeasonJob({ id: job.id, startAt }));
  };

  if (!jobs.length && !missed) return null;

  return (
    <div className="dl-queue">
      <div className="dl-page__subtitle" style={{ marginBottom: 8 }}>
        {t("seasonQueue.title")}
      </div>

      {missed && (
        <div className="dl-queue__missed">
          <div>
            {t("seasonQueue.missed", {
              title: missed.title,
              season: missed.season,
              count: missed.episodes,
            })}
          </div>
          <div style={{ display: "flex", gap: 8, marginTop: 8 }}>
            <button
              className="btn btn-primary"
              style={{ fontSize: 12, padding: "4px 12px" }}
              onClick={() => {
                const id = missed.id;
                setMissed(null);
                run(() => window.electron.startSeasonJob({ id }));
              }}
            >
              {t("seasonQueue.startNow")}
            </button>
            <button
              className="btn btn-ghost"
              style={{ fontSize: 12, padding: "4px 12px" }}
              onClick={() => {
                const job = jobs.find((item) => item.id === missed.id);
                if (job) openSchedule(job);
                else setMissed(null);
              }}
            >
              {t("seasonQueue.reschedule")}
            </button>
          </div>
        </div>
      )}

      {error && <div className="download-error">{error}</div>}

      {jobs.map((job) => {
        const { progress } = job;
        const isQueued = job.status === "queued";
        const isRunning = job.status === "running";
        return (
          <div key={job.id} className="dl-queue__card">
            <div className="dl-queue__head">
              <span className="dl-queue__name">
                <DownloadIcon /> {job.seriesName} ·{" "}
                {t("tv.episodes.season", { number: job.season })}
              </span>
              <span className={`dl-queue__status dl-queue__status--${job.status}`}>
                {t(`seasonQueue.status.${job.status}`)}
              </span>
            </div>
            <div className="dl-queue__meta">
              {t("seasonQueue.meta", {
                count: job.episodes.length,
                done: progress.completed,
                failed: progress.failed,
                source: job.sourceId,
              })}
              {job.startAt && isQueued && (
                <> · {t("seasonQueue.startsAt", { time: new Date(job.startAt).toLocaleString() })}</>
              )}
            </div>

            {scheduling === job.id && (
              <div className="dl-queue__schedule">
                <input
                  type="datetime-local"
                  value={when}
                  onChange={(event) => setWhen(event.target.value)}
                />
                <button className="btn btn-secondary" style={{ fontSize: 12 }} onClick={() => schedule(job)}>
                  {t("seasonQueue.confirm")}
                </button>
                <button className="btn btn-ghost" style={{ fontSize: 12 }} onClick={() => setScheduling(null)}>
                  {t("downloadModal.cancel")}
                </button>
              </div>
            )}

            <div className="dl-queue__actions">
              {isQueued && (
                <>
                  <button
                    className="btn btn-primary"
                    style={{ fontSize: 12, padding: "4px 12px" }}
                    onClick={() => run(() => window.electron.startSeasonJob({ id: job.id }))}
                  >
                    {t("seasonQueue.startNow")}
                  </button>
                  <button
                    className="btn btn-ghost"
                    style={{ fontSize: 12, padding: "4px 12px" }}
                    onClick={() => openSchedule(job)}
                  >
                    {t("seasonQueue.schedule")}
                  </button>
                </>
              )}
              {isRunning && (
                <button
                  className="btn btn-ghost"
                  style={{ fontSize: 12, padding: "4px 12px" }}
                  onClick={() => run(() => window.electron.cancelSeasonJob({ id: job.id }))}
                >
                  {t("seasonQueue.cancel")}
                </button>
              )}
              {!isRunning && (
                <button
                  className="btn btn-ghost"
                  style={{ fontSize: 12, padding: "4px 12px" }}
                  onClick={() => run(() => window.electron.removeSeasonJob({ id: job.id }))}
                >
                  {t("seasonQueue.remove")}
                </button>
              )}
            </div>
          </div>
        );
      })}
    </div>
  );
}
