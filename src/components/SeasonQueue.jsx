import { useCallback, useEffect, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import DateRangePicker from "./DateRangePicker";
import { DownloadIcon } from "./Icons";

const localDate = (date) => {
  const pad = (value) => String(value).padStart(2, "0");
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
};

const TIMES = Array.from({ length: 48 }, (_, index) => {
  const hours = String(Math.floor(index / 2)).padStart(2, "0");
  const minutes = index % 2 ? "30" : "00";
  return `${hours}:${minutes}`;
});

/**
 * The season queue: jobs waiting, running, scheduled or finished. A job can be
 * parked here without downloading, started by hand, or told to start at a
 * date and time; one whose time passed while the app was closed asks first.
 */
export default function SeasonQueue() {
  const { t } = useTranslation();
  const [jobs, setJobs] = useState([]);
  const [missed, setMissed] = useState(null);
  const [scheduling, setScheduling] = useState(null); // job id
  const [date, setDate] = useState(() => localDate(new Date()));
  const [time, setTime] = useState("03:00");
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
    const when = job.startAt ? new Date(job.startAt) : new Date(Date.now() + 3600_000);
    setDate(localDate(when));
    setTime(
      `${String(when.getHours()).padStart(2, "0")}:${String(when.getMinutes()).padStart(2, "0")}`,
    );
    setScheduling(job.id);
  };

  const schedule = (job) => {
    const startAt = new Date(`${date}T${time}:00`).getTime();
    if (!Number.isFinite(startAt)) {
      setError(t("seasonQueue.pickTime"));
      return;
    }
    setScheduling(null);
    setMissed((current) => (current?.id === job.id ? null : current));
    run(() => window.electron.scheduleSeasonJob({ id: job.id, startAt }));
  };

  const timeOptions = useMemo(() => {
    // A scheduled minute that is not on the half hour still has to show.
    if (TIMES.includes(time)) return TIMES;
    return [...TIMES, time].sort();
  }, [time]);

  if (!jobs.length && !missed) return null;

  return (
    <div className="dl-page__section">
      <div className="settings-section-title dl-section-title">
        {t("seasonQueue.title")}
      </div>

      {missed && (
        <div className="dl-card dl-queue__missed">
          <div className="dl-card__name">
            {t("seasonQueue.missed", {
              title: missed.title,
              season: missed.season,
              count: missed.episodes,
            })}
          </div>
          <div className="dl-card__meta" style={{ gap: 8 }}>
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

      <div className="dl-page__list">
        {jobs.map((job) => {
          const { progress } = job;
          const isQueued = job.status === "queued";
          const isRunning = job.status === "running";
          const percent = progress.total
            ? Math.round((progress.completed / progress.total) * 100)
            : 0;
          return (
            <div key={job.id} className="dl-card dl-card-active">
              <div className="dl-card__header">
                <div className="dl-card__info">
                  <div className="dl-card__name">
                    <DownloadIcon /> {job.seriesName} ·{" "}
                    {t("tv.episodes.season", { number: job.season })}
                  </div>
                  <div className="dl-card__meta">
                    <span>
                      {t("seasonQueue.meta", {
                        count: job.episodes.length,
                        done: progress.completed,
                        failed: progress.failed,
                        source: job.sourceId,
                      })}
                    </span>
                    <span>{t(`seasonQueue.status.${job.status}`)}</span>
                    {job.startAt && isQueued && (
                      <span>
                        {t("seasonQueue.startsAt", {
                          time: new Date(job.startAt).toLocaleString(),
                        })}
                      </span>
                    )}
                  </div>
                </div>
                <div className="dl-card__right">
                  <div className="dl-card__pct">{percent}%</div>
                </div>
              </div>

              <div className="dl-card__bar-wrap">
                <div
                  className={`dl-card__bar-fill${percent > 0 ? " dl-card__bar-fill--active" : ""}`}
                  style={{ width: `${Math.min(percent, 100)}%` }}
                />
              </div>

              <div className="dl-card__meta" style={{ gap: 8, marginTop: 8 }}>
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

              {scheduling === job.id && (
                <div className="dl-queue__schedule">
                  <DateRangePicker
                    from={date}
                    to={date}
                    onChange={(from) => from && setDate(from)}
                  />
                  <div className="dl-queue__time">
                    <select
                      className="db-input"
                      value={time}
                      onChange={(event) => setTime(event.target.value)}
                    >
                      {timeOptions.map((value) => (
                        <option key={value} value={value}>
                          {value}
                        </option>
                      ))}
                    </select>
                    <button className="btn btn-secondary" onClick={() => schedule(job)}>
                      {t("seasonQueue.confirm")}
                    </button>
                    <button className="btn btn-ghost" onClick={() => setScheduling(null)}>
                      {t("downloadModal.cancel")}
                    </button>
                  </div>
                </div>
              )}
            </div>
          );
        })}
      </div>
    </div>
  );
}
