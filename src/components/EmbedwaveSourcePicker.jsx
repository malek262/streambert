import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { CloseIcon } from "./Icons";

/**
 * Server picker for the native EmbedWave source.
 *
 * Level 1 lists the providers the provider catalog returned for this title,
 * with what each one actually offers (best file, how many, how fast it
 * answered). Level 2 lists the files of one provider. The app never guesses:
 * auto-pick already chose a stream, this is how the viewer overrides it.
 */
export default function EmbedwaveSourcePicker({
  providers,
  loading,
  pin,
  onLoadSources,
  onPickSource,
  onForget,
  onClose,
}) {
  const { t } = useTranslation();
  const [selected, setSelected] = useState(null);
  const [sources, setSources] = useState(null);
  const [loadingSources, setLoadingSources] = useState(false);
  const [error, setError] = useState(null);
  const [remember, setRemember] = useState(true);

  useEffect(() => {
    const handler = (e) => {
      if (e.key === "Escape") {
        if (selected) {
          setSelected(null);
          setSources(null);
          setError(null);
        } else {
          onClose();
        }
      }
    };
    window.addEventListener("keydown", handler);
    return () => window.removeEventListener("keydown", handler);
  }, [onClose, selected]);

  const openProvider = async (provider) => {
    setSelected(provider);
    setSources(null);
    setError(null);
    setLoadingSources(true);
    try {
      const res = await onLoadSources(provider);
      if (!res?.ok) {
        setError(res?.error || t("sources.embedwave.loadFailed"));
      } else {
        setSources(res.sources || []);
      }
    } catch (e) {
      setError(e?.message || t("sources.embedwave.loadFailed"));
    } finally {
      setLoadingSources(false);
    }
  };

  const statusLine = (provider) => {
    if (provider.status === "cooldown") return t("sources.embedwave.unavailable");
    if (provider.status === "timeout") return t("sources.embedwave.timedOut");
    if (provider.status === "skipped") return t("sources.embedwave.skipped");
    if (provider.status === "error") return provider.error || t("sources.embedwave.failed");
    if (provider.status === "pending") return t("sources.embedwave.pending");
    if (!provider.count) return t("sources.embedwave.noSources");
    const parts = [t("sources.embedwave.files", { count: provider.count })];
    if (provider.best) parts.push(provider.best);
    if (Number.isFinite(provider.latencyMs)) {
      parts.push(t("sources.embedwave.latency", { ms: Math.round(provider.latencyMs) }));
    }
    return parts.join(" · ");
  };

  const sourceLine = (source) => {
    const parts = [];
    if (source.resolution) parts.push(`${source.resolution}p`);
    if (Number.isFinite(source.sizeGB)) {
      parts.push(
        source.sizeGB >= 1
          ? `${source.sizeGB.toFixed(2)} GB`
          : `${Math.max(1, Math.round(source.sizeGB * 1024))} MB`,
      );
    }
    if (source.audio?.length) parts.push(source.audio.join("/"));
    if (source.tags?.length) parts.push(source.tags.join(" "));
    return parts.join(" · ");
  };

  const unusable = (source) => {
    if (source.reason === "page") return t("sources.embedwave.needsProviderPlayer");
    if (source.reason === "container") return t("sources.embedwave.unsupportedFormat");
    if (source.reason === "embed") return t("sources.embedwave.embedOnly");
    return t("sources.embedwave.unavailable");
  };

  return (
    <div className="blocked-modal-overlay" onClick={onClose}>
      <div className="arabic-picker" onClick={(e) => e.stopPropagation()}>
        <div className="blocked-modal-header">
          <div className="blocked-modal-title">
            {selected
              ? selected.name
              : t("sources.embedwave.title")}
          </div>
          <button
            className="blocked-modal-close"
            onClick={onClose}
            title={t("common.close")}
          >
            <CloseIcon />
          </button>
        </div>

        <div className="arabic-picker__hint">
          {selected
            ? t("sources.embedwave.sourceHint")
            : t("sources.embedwave.hint")}
        </div>

        <div className="arabic-picker__list">
          {!selected &&
            loading &&
            !providers?.length && (
              <div className="arabic-picker__sub" style={{ padding: "8px 10px" }}>
                {t("sources.embedwave.loading")}
              </div>
            )}

          {!selected &&
            !loading &&
            !providers?.length && (
              <div className="arabic-picker__sub" style={{ padding: "8px 10px" }}>
                {t("sources.embedwave.noProviders")}
              </div>
            )}

          {!selected &&
            (providers || []).map((provider) => {
              const blocked =
                provider.unavailable ||
                provider.status === "cooldown" ||
                provider.status === "timeout" ||
                provider.status === "skipped" ||
                provider.status === "error" ||
                provider.status === "pending";
              const pinned = pin?.provider === provider.id;
              return (
                <button
                  key={provider.id}
                  className={
                    "arabic-picker__item" +
                    (blocked ? " embedwave-picker__item--disabled" : "") +
                    (pinned ? " embedwave-picker__item--pinned" : "")
                  }
                  disabled={blocked}
                  onClick={() => openProvider(provider)}
                >
                  {provider.flagImg ? (
                    <img
                      className="embedwave-picker__flag"
                      src={provider.flagImg}
                      alt=""
                      loading="lazy"
                    />
                  ) : (
                    <div className="embedwave-picker__flag embedwave-picker__flag--empty" />
                  )}
                  <div className="arabic-picker__meta">
                    <span className="arabic-picker__title">
                      {provider.name}
                      {pinned && (
                        <span className="embedwave-picker__pin">
                          {t("sources.embedwave.pinned")}
                        </span>
                      )}
                    </span>
                    <span className="arabic-picker__sub">{statusLine(provider)}</span>
                  </div>
                </button>
              );
            })}

          {selected && loadingSources && (
            <div className="arabic-picker__sub" style={{ padding: "8px 10px" }}>
              {t("sources.embedwave.loadingSources")}
            </div>
          )}

          {selected && error && (
            <div className="arabic-picker__sub" style={{ padding: "8px 10px" }}>
              {error}
            </div>
          )}

          {selected &&
            !loadingSources &&
            !error &&
            sources &&
            !sources.length && (
              <div className="arabic-picker__sub" style={{ padding: "8px 10px" }}>
                {t("sources.embedwave.noSources")}
              </div>
            )}

          {selected &&
            !loadingSources &&
            (sources || []).map((source, index) => (
              <button
                key={source.id || source.url || index}
                className={
                  "arabic-picker__item" +
                  (source.playable ? "" : " embedwave-picker__item--disabled")
                }
                disabled={!source.playable}
                onClick={() => onPickSource({ provider: selected, source, remember })}
              >
                <div className="arabic-picker__meta">
                  <span className="arabic-picker__title">
                    {source.label || t("sources.embedwave.stream")}
                  </span>
                  <span className="arabic-picker__sub">
                    {source.playable
                      ? sourceLine(source) || source.type
                      : unusable(source)}
                  </span>
                </div>
              </button>
            ))}
        </div>

        <div className="blocked-modal-footer embedwave-picker__footer">
          {selected ? (
            <>
              <label className="embedwave-picker__remember">
                <input
                  type="checkbox"
                  checked={remember}
                  onChange={(e) => setRemember(e.target.checked)}
                />
                {t("sources.embedwave.remember")}
              </label>
              <button
                className="btn btn-ghost"
                onClick={() => {
                  setSelected(null);
                  setSources(null);
                  setError(null);
                }}
              >
                {t("sources.embedwave.back")}
              </button>
            </>
          ) : (
            <>
              {pin ? (
                <button className="btn btn-ghost" onClick={onForget}>
                  {t("sources.embedwave.forget")}
                </button>
              ) : (
                <span />
              )}
              <button className="btn btn-ghost" onClick={onClose}>
                {t("sources.picker.cancel")}
              </button>
            </>
          )}
        </div>
      </div>
    </div>
  );
}
