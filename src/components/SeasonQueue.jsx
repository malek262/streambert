import { useEffect, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import i18n from "../i18n";
import { imgUrl } from "../utils/api";
import { seasonSourceGroups } from "../utils/seasonSources.mjs";
import { clockOf, dayOffset, defaultStart } from "../utils/scheduleTime.mjs";
import { jobState, parseSize } from "../utils/downloadSeries.mjs";
import useSeasonJobs from "../utils/useSeasonJobs";
import useAnchoredPopover from "../utils/useAnchoredPopover";
import SchedulePicker, { untilLabel } from "./SchedulePicker";
import { ClockIcon, TVIcon, WarningIcon } from "./Icons";

const STATE_TONE = {
  scheduled: "info",
  queued: "neutral",
  running: "live",
  done: "done",
  cancelled: "muted",
};

function Poster({ posterPath }) {
  const [errored, setErrored] = useState(false);
  if (!posterPath || errored) {
    return (
      <div className="dl-queue__poster dl-queue__poster--empty">
        <TVIcon size={18} />
      </div>
    );
  }
  return (
    <img
      className="dl-queue__poster"
      src={imgUrl(posterPath, "w154")}
      alt=""
      onError={() => setErrored(true)}
    />
  );
}

/**
 * The season queue: jobs waiting, running, scheduled or finished. A job can be
 * parked here without downloading, started by hand, or told to start at a
 * date and time; one whose time passed while the app was closed asks first.
 */
export default function SeasonQueue() {
  const { t } = useTranslation();
  const jobs = useSeasonJobs();
  const [missed, setMissed] = useState(null);
  const [scheduling, setScheduling] = useState(null); // job id
  const [busyId, setBusyId] = useState(null);
  const [error, setError] = useState(null);
  const [sureId, setSureId] = useState(null);
  const { triggerRef, panelRef, position } = useAnchoredPopover(
    scheduling !== null,
    () => setScheduling(null),
  );

  const sourceLabels = useMemo(() => {
    const labels = new Map();
    for (const group of seasonSourceGroups()) {
      for (const source of group.sources) labels.set(source.id, source.label);
    }
    return labels;
  }, []);

  useEffect(() => {
    const offMissed = window.electron.onSeasonJobMissed?.((job) => setMissed(job));
    return () => {
      offMissed?.();
    };
  }, []);


  const run = async (id, action) => {
    setError(null);
    setBusyId(id);
    try {
      const res = await action();
      if (res && res.ok === false) setError(res.error || t("seasonQueue.failed"));
    } catch (e) {
      setError(e?.message || t("seasonQueue.failed"));
    } finally {
      setBusyId(null);
    }
  };

  const schedule = (job, startAt) => {
    setScheduling(null);
    setMissed((current) => (current?.id === job.id ? null : current));
    run(job.id, () => window.electron.scheduleSeasonJob({ id: job.id, startAt }));
  };

  const dayLabel = (ms) => {
    const offset = dayOffset(ms);
    if (offset === 0) return t("schedule.onToday");
    if (offset === 1) return t("schedule.onTomorrow");
    return new Intl.DateTimeFormat(i18n.language, {
      weekday: "short",
      day: "numeric",
      month: "short",
    }).format(new Date(ms));
  };

  if (!jobs.length && !missed) return null;

  return (
    <div className="dl-page__section">
      <div className="settings-section-title dl-section-title">
        {t("seasonQueue.title")}
        {jobs.length > 0 && (
          <span className="library-tab__count">{jobs.length}</span>
        )}
      </div>

      {missed && (
        <div className="dl-queue__missed">
          <WarningIcon size={16} />
          <span className="dl-queue__missed-text">
            {t("seasonQueue.missed", {
              title: missed.title,
              season: missed.season,
              count: missed.episodes,
            })}
          </span>
          <div className="dl-queue__missed-actions">
            <button
              className="btn btn-primary btn--sm"
              disabled={busyId === missed.id}
              onClick={() => {
                const id = missed.id;
                setMissed(null);
                run(id, () => window.electron.startSeasonJob({ id }));
              }}
            >
              {t("seasonQueue.startNow")}
            </button>
            <button
              className="btn btn-ghost btn--sm"
              onClick={() => {
                const job = jobs.find((item) => item.id === missed.id);
                setMissed(null);
                if (job) setScheduling(job.id);
              }}
            >
              {t("seasonQueue.reschedule")}
            </button>
          </div>
        </div>
      )}

      {error && <div className="download-error">{error}</div>}

      <div className="dl-queue__list">
        {jobs.map((job) => {
          const { progress } = job;
          const state = jobState(job);
          const isQueued = job.status === "queued";
          const isRunning = job.status === "running";
          const busy = busyId === job.id;
          const open = scheduling === job.id;
          const percent = progress.total
            ? Math.round((progress.completed / progress.total) * 100)
            : 0;
          const showProgress = !isQueued;
          const source = sourceLabels.get(job.sourceId) || job.sourceId;
          const activeEntry = (job.entries || []).find(
            (entry) => entry.status === "downloading",
          );
          const activeSize = activeEntry?.size || null;
          const activePercent = (() => {
            const parts = String(activeSize || "").split("/");
            if (parts.length !== 2) return null;
            const done = parseSize(parts[0]);
            const total = parseSize(parts[1]);
            if (!done || !total) return null;
            return Math.round((done / total) * 100);
          })();
          const seasonLabel = t("tv.episodes.season", { number: job.season });
          return (
            <div
              key={job.id}
              className={`dl-queue dl-queue--${state}${open ? " dl-queue--open" : ""}`}
            >
              <div className="dl-queue__main">
                <Poster posterPath={job.posterPath} />

                <div className="dl-queue__body">
                  <div className="dl-queue__title">
                    <span className="dl-queue__name" title={job.seriesName}>
                      {job.seriesName}
                    </span>
                    <span className="dl-queue__season">{seasonLabel}</span>
                    <span
                      className={`dl-chip dl-chip--${STATE_TONE[state] || "neutral"}`}
                    >
                      {t(`seasonQueue.state.${state}`)}
                    </span>
                  </div>

                  <div className="dl-queue__meta">
                    <span>
                      {t("seasonQueue.episodes", { count: job.episodes.length })}
                    </span>
                    <span>{t("seasonQueue.server", { name: source })}</span>
                    {progress.failed > 0 && (
                      <span className="dl-queue__failed">
                        {t("seasonQueue.failedCount", { count: progress.failed })}
                      </span>
                    )}
                  </div>

                  {state === "scheduled" && !open && (
                    <div className="dl-queue__when">
                      <ClockIcon size={13} />
                      <span>
                        {t("seasonQueue.startsAt", {
                          day: dayLabel(job.startAt),
                          time: clockOf(job.startAt),
                        })}
                      </span>
                      <span className="dl-queue__rel">
                        {untilLabel(t, job.startAt)}
                      </span>
                    </div>
                  )}

                  {state === "queued" && !open && (
                    <div className="dl-queue__when dl-queue__when--idle">
                      {t("seasonQueue.idleHint")}
                    </div>
                  )}
                  {open && (
                    <div className="dl-queue__when dl-queue__when--idle">
                      {t("seasonQueue.picking")}
                    </div>
                  )}

                  {showProgress && (
                    <div className="dl-queue__progress">
                      <span className="dl-queue__count">
                        {t("seasonQueue.progress", {
                          done: progress.completed,
                          total: progress.total,
                        })}
                        {activeSize ? ` · ${activeSize}` : ""}
                      </span>
                      <span className="dl-queue__bar-row">
                        <span className="dl-queue__bar">
                          <span
                            className={`dl-queue__bar-fill${isRunning ? " dl-queue__bar-fill--live" : ""}`}
                            style={{ width: `${Math.min(percent, 100)}%` }}
                          />
                        </span>
                        <span className="dl-queue__pct">{percent}%</span>
                      </span>
                    </div>
                  )}
                </div>

                <div className="dl-queue__actions">
                  {isQueued && (
                    <>
                      <button
                        className="btn btn-primary btn--sm"
                        disabled={busy || open}
                        onClick={() =>
                          run(job.id, () =>
                            window.electron.startSeasonJob({ id: job.id }),
                          )
                        }
                      >
                        {t("seasonQueue.startNow")}
                      </button>
                      <span className="dl-popover-anchor">
                        <button
                          ref={open ? triggerRef : null}
                          className={`btn btn-ghost btn--sm${open ? " btn--on" : ""}`}
                          aria-expanded={open}
                          disabled={busy}
                          onClick={() =>
                            setScheduling((current) =>
                              current === job.id ? null : job.id,
                            )
                          }
                        >
                          {job.startAt
                            ? t("seasonQueue.reschedule")
                            : t("seasonQueue.schedule")}
                        </button>
                        {open && <div className="dl-scrim" aria-hidden="true" />}
                        {open && (
                          <div
                            className={`dl-popover${position?.up ? " dl-popover--up" : ""}`}
                            ref={panelRef}
                            style={{
                              top: position ? `${Math.round(position.top)}px` : 0,
                              left: position ? `${Math.round(position.left)}px` : 0,
                              visibility: position ? "visible" : "hidden",
                            }}
                          >
                            <SchedulePicker
                              caretX={position?.caretX ?? null}
                              initial={
                                job.startAt && job.startAt > Date.now()
                                  ? job.startAt
                                  : defaultStart()
                              }
                              summary={t("schedule.summary", {
                                title: job.seriesName,
                                seasons: seasonLabel,
                                count: job.episodes.length,
                              })}
                              busy={busy}
                              onCancel={() => setScheduling(null)}
                              onConfirm={(startAt) => schedule(job, startAt)}
                            />
                          </div>
                        )}
                      </span>
                    </>
                  )}
                  {isRunning && (
                    <button
                      className="btn btn-ghost btn--sm"
                      disabled={busy}
                      onClick={() =>
                        run(job.id, () => window.electron.cancelSeasonJob({ id: job.id }))
                      }
                    >
                      {t("seasonQueue.stop")}
                    </button>
                  )}
                  <button
                    className={`btn btn-ghost btn--sm dl-queue__remove${sureId === job.id ? " dl-queue__remove--sure" : ""}`}
                    disabled={busy || open || isRunning}
                    title={isRunning ? t("seasonQueue.removeRunning") : undefined}
                    onClick={() => {
                      if (sureId !== job.id) {
                        setSureId(job.id);
                        setTimeout(() => setSureId(null), 4000);
                        return;
                      }
                      setSureId(null);
                      run(job.id, () => window.electron.removeSeasonJob({ id: job.id }));
                    }}
                  >
                    {sureId === job.id
                      ? t("downloads.confirmRemove")
                      : t("seasonQueue.remove")}
                  </button>
                </div>
              </div>

            </div>
          );
        })}
      </div>
    </div>
  );
}
