import { useEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { CloseIcon } from "./Icons";
import { sortProviders, sortSources } from "../utils/embedwaveSort.mjs";
import { resolutionChip, sourceSummary } from "../utils/embedwaveFormat.mjs";
import { providerNeedsRetry } from "../utils/embedwaveSelection.mjs";
import "./EmbedwaveSourcePicker.css";

/**
 * Server picker for the native EmbedWave source.
 *
 * Level 1 lists the providers the provider catalog returned for this title,
 * with what each one actually offers (best file, how many, how fast it
 * answered), ordered by quality and then by speed. Level 2 lists the files of
 * one provider. The app never guesses: auto-pick already chose a stream, this
 * is how the viewer overrides it, and the server and file that are playing
 * right now stay marked in both levels.
 */
export default function EmbedwaveSourcePicker({
  providers,
  loading,
  pin,
  current,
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
  // Bumped on every provider open and on close/back, so a slow list request
  // that belonged to the previous provider cannot paint over the new one.
  const requestRef = useRef(0);

  const providerList = useMemo(() => sortProviders(providers), [providers]);
  const sourceList = useMemo(() => sortSources(sources), [sources]);

  const clearSelection = () => {
    requestRef.current += 1;
    setSelected(null);
    setSources(null);
    setError(null);
    setLoadingSources(false);
  };

  useEffect(() => {
    const handler = (e) => {
      if (e.key === "Escape") {
        if (selected) {
          clearSelection();
        } else {
          onClose();
        }
      }
    };
    window.addEventListener("keydown", handler);
    return () => window.removeEventListener("keydown", handler);
  }, [onClose, selected]);

  // Closing the dialog invalidates whatever file list is still in flight.
  useEffect(
    () => () => {
      requestRef.current += 1;
    },
    [],
  );

  const openProvider = async (provider) => {
    const request = requestRef.current + 1;
    requestRef.current = request;
    setSelected(provider);
    setSources(null);
    setError(null);
    setLoadingSources(true);
    try {
      const res = await onLoadSources(provider);
      if (requestRef.current !== request) return;
      if (!res?.ok) {
        setError(res?.error || t("sources.embedwave.loadFailed"));
      } else {
        setSources(res.sources || []);
      }
    } catch (e) {
      if (requestRef.current !== request) return;
      setError(e?.message || t("sources.embedwave.loadFailed"));
    } finally {
      if (requestRef.current === request) setLoadingSources(false);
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

  const sourceLine = (source) => sourceSummary(source);

  const unusable = (source) => {
    if (source.reason === "page") return t("sources.embedwave.needsProviderPlayer");
    if (source.reason === "container") return t("sources.embedwave.unsupportedFormat");
    if (source.reason === "embed") return t("sources.embedwave.embedOnly");
    return t("sources.embedwave.unavailable");
  };

  const qualityChip = (resolution) => {
    const label = resolutionChip(resolution);
    if (!label) return null;
    return <span className="embedwave-picker__quality">{label}</span>;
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

        {current?.providerName && (
          <div className="embedwave-picker__current">
            <span className="embedwave-picker__current-dot" />
            <span className="embedwave-picker__current-text">
              {t("sources.embedwave.nowPlaying", {
                server: current.providerName,
              })}
              {current.sourceLabel ? ` · ${current.sourceLabel}` : ""}
            </span>
          </div>
        )}

        <div className="arabic-picker__list">
          {!selected &&
            loading &&
            !providerList.length && (
              <div className="arabic-picker__sub" style={{ padding: "8px 10px" }}>
                {t("sources.embedwave.loading")}
              </div>
            )}

          {!selected &&
            !loading &&
            !providerList.length && (
              <div className="arabic-picker__sub" style={{ padding: "8px 10px" }}>
                {t("sources.embedwave.noProviders")}
              </div>
            )}

          {!selected &&
            providerList.map((provider) => {
              const retry = providerNeedsRetry(provider);
              const pinned = pin?.provider === provider.id;
              const playing = current?.providerId === provider.id;
              return (
                <button
                  key={provider.id}
                  className={
                    "arabic-picker__item" +
                    (retry && !playing ? " embedwave-picker__item--retry" : "") +
                    (pinned ? " embedwave-picker__item--pinned" : "") +
                    (playing ? " embedwave-picker__item--current" : "")
                  }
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
                      {playing && (
                        <span className="embedwave-picker__now">
                          {t("sources.embedwave.playing")}
                        </span>
                      )}
                      {pinned && (
                        <span className="embedwave-picker__pin">
                          {t("sources.embedwave.pinned")}
                        </span>
                      )}
                    </span>
                    <span className="arabic-picker__sub">{statusLine(provider)}</span>
                  </div>
                  {retry && !playing ? (
                    <span className="embedwave-picker__retry-mark" aria-hidden="true">
                      ↻
                    </span>
                  ) : (
                    qualityChip(provider.bestResolution)
                  )}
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
            !sourceList.length && (
              <div className="arabic-picker__sub" style={{ padding: "8px 10px" }}>
                {t("sources.embedwave.noSources")}
              </div>
            )}

          {selected &&
            !loadingSources &&
            sourceList.map((source, index) => {
              const playing = current?.sourceUrl === source.url;
              return (
                <button
                  key={source.id || source.url || index}
                  className={
                    "arabic-picker__item" +
                    (source.playable ? "" : " embedwave-picker__item--disabled") +
                    (playing ? " embedwave-picker__item--current" : "")
                  }
                  disabled={!source.playable}
                  onClick={() => onPickSource({ provider: selected, source, remember })}
                >
                  <div className="arabic-picker__meta">
                    <span className="arabic-picker__title">
                      {source.label || t("sources.embedwave.stream")}
                      {playing && (
                        <span className="embedwave-picker__now">
                          {t("sources.embedwave.playing")}
                        </span>
                      )}
                    </span>
                    <span className="arabic-picker__sub">
                      {source.playable
                        ? sourceLine(source) || source.type
                        : unusable(source)}
                    </span>
                  </div>
                  {qualityChip(source.resolution)}
                </button>
              );
            })}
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
              <button className="btn btn-ghost" onClick={clearSelection}>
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
