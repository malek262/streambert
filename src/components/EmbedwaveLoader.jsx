import { useTranslation } from "react-i18next";

/**
 * Loading screen for the native EmbedWave resolver.
 *
 * The player area is blank while the main process asks every server for its
 * files, verifies a stream and starts the local player. This is what fills
 * that gap: the title being opened, how far the sweep has got, and the server
 * it settled on. It replaces the plain spinner the other sources use, because
 * here the wait is measurable and the viewer may want to know what was picked.
 */
export default function EmbedwaveLoader({
  providers,
  current,
  pending,
  playerStarting,
  title,
  backdrop,
}) {
  const { t } = useTranslation();

  const list = providers || [];
  const answered = list.filter((entry) => entry.status !== "pending").length;
  const total = list.length;
  const percent = total > 0 ? Math.round((answered / total) * 100) : 0;
  // A pending pick is not the current stream yet, but it does name the server
  // the viewer just chose, so the wait is attributed correctly.
  const active = pending || current;

  const stage = playerStarting
    ? t("sources.embedwave.stages.player")
    : active?.providerName
      ? t("sources.embedwave.stages.opening", { server: active.providerName })
      : t("sources.embedwave.stages.search");

  return (
    <div className="embedwave-loader">
      {backdrop ? (
        <div
          className="embedwave-loader__backdrop"
          style={{ backgroundImage: `url(${backdrop})` }}
        />
      ) : null}
      <div className="embedwave-loader__body">
        <div className="embedwave-loader__ring" aria-hidden="true">
          <span />
        </div>
        {title ? <div className="embedwave-loader__title">{title}</div> : null}
        <div className="embedwave-loader__stage" role="status" aria-live="polite">
          {stage}
        </div>
        {total > 0 && !pending && (
          <div className="embedwave-loader__progress">
            <div className="embedwave-loader__bar">
              <span style={{ width: `${percent}%` }} />
            </div>
            <span className="embedwave-loader__count">
              {t("sources.embedwave.answered", { done: answered, total })}
            </span>
          </div>
        )}
        {active?.sourceLabel ? (
          <div className="embedwave-loader__server">{active.sourceLabel}</div>
        ) : null}
      </div>
    </div>
  );
}
