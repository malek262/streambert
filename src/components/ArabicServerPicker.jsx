import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useTranslation } from "react-i18next";
import { CloseIcon } from "./Icons";
import PlayerGuest from "./PlayerGuest";
import { resolveArabicServerFlow, resolveWebviewStream } from "../utils/arabicSourceFlow";
import { getGamepadFocus, setGamepadFocus } from "../utils/gamepadSpatialNav";
import { storage } from "../utils/storage";

/**
 * The servers a provider's own watch page offers.
 *
 * The resolver plays the first one that serves a stream and hands the whole
 * list here, so the viewer can move to another one. Several of these servers
 * are dead at any given moment — the page lists what its own embed hosts
 * answer with, not what works — so a pick that fails reports why and leaves
 * the current stream alone.
 */
export default function ArabicServerPicker({
  selection,
  progressKey,
  isCurrent,
  onReady,
  onRefresh,
  onClose,
}) {
  const { t } = useTranslation();
  const { servers, serverId: currentId, sourceId, pageUrl } = selection;
  const [pending, setPending] = useState(null);
  const [failed, setFailed] = useState(null);
  const [probe, setProbe] = useState(null);
  const guest = useRef(null);
  const panel = useRef(null);
  const controller = useRef(null);
  const loading = pending != null;

  useEffect(() => {
    const previous = getGamepadFocus() || document.activeElement;
    setGamepadFocus(panel.current.querySelector(".arabic-picker__item:not(:disabled)"));
    return () => {
      controller.current?.abort();
      if (previous?.isConnected) setGamepadFocus(previous, { scroll: false });
    };
  }, []);

  async function finish(result, server) {
    if (controller.current?.signal.aborted || !isCurrent()) return;
    setProbe(null);
    setPending(null);
    if (!result?.ok || !result.playerUrl) {
      setFailed(server);
      const refreshed = await onRefresh?.();
      if (refreshed?.length) setFailed({ ...server, missing: !refreshed.some(item => item.label === server.label) });
      return;
    }
    onReady(result);
  }

  async function pick(server) {
    if (loading || !isCurrent()) return;
    const request = new AbortController();
    controller.current = request;
    setPending(server);
    setFailed(null);
    const current = () => !request.signal.aborted && isCurrent();
    try {
      const result = await resolveArabicServerFlow(
        { sourceId, url: pageUrl, serverId: server.id },
        { startTime: storage.get("dlTime_" + progressKey) || 0, isCurrent: current },
      );
      if (!current()) return;
      if (result.ok && result.kind === "webview") setProbe({ result, server });
      else finish(result, server);
    } catch { finish(null, server); }
  }

  // Fasel builds its JW config in the guest. Keep the playing frame mounted
  // until the chosen page has produced a local player of its own.
  useEffect(() => {
    if (!probe) return;
    const controller = new AbortController();
    const { signal } = controller;
    resolveWebviewStream(guest.current, {
      signal, pageUrl, startTime: storage.get("dlTime_" + progressKey) || 0,
    }).then(started => {
      if (!signal.aborted) finish({ ...probe.result, ...started }, probe.server);
    }).catch(() => { if (!signal.aborted) finish(null, probe.server); });
    return () => controller.abort();
    // Only a new explicit selection starts a probe.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [probe, progressKey]);

  useEffect(() => {
    const handler = (event) => {
      if (event.key === "Escape") {
        event.preventDefault();
        event.stopPropagation();
        onClose();
      }
    };
    window.addEventListener("keydown", handler, true);
    return () => window.removeEventListener("keydown", handler, true);
  }, [onClose]);

  return createPortal(
    <div className="blocked-modal-overlay arabic-servers-overlay" onClick={onClose}>
      <div ref={panel} className="arabic-picker" role="dialog" aria-modal="true" aria-label={t("sources.embedwave.servers")} onClick={(event) => event.stopPropagation()}>
        {probe && <PlayerGuest ref={guest} src={probe.result.url} partition="persist:player"
          sandbox="allow-scripts allow-same-origin allow-forms" data-gamepad-ignore="true" tabIndex={-1}
          style={{ position: "absolute", width: 1, height: 1, opacity: 0, pointerEvents: "none" }} />}
        <div className="blocked-modal-header">
          <div className="blocked-modal-title">{t("sources.embedwave.servers")}</div>
          <button
            className="blocked-modal-close"
            data-gamepad-close
            onClick={onClose}
            title={t("common.close")}
          >
            <CloseIcon />
          </button>
        </div>

        {failed ? (
          <div role="alert" className="arabic-picker__sub" style={{ padding: "8px 10px" }}>
            {failed.missing ? t("sources.embedwave.noSources") : `${failed.label} · ${t("sources.unavailable")}`}
          </div>
        ) : null}

        <div className="arabic-picker__list">
          {loading && !servers.length ? (
            <div className="arabic-picker__sub" style={{ padding: "8px 10px" }}>
              {t("sources.embedwave.loading")}
            </div>
          ) : null}

          {!loading && !servers.length ? (
            <div className="arabic-picker__sub" style={{ padding: "8px 10px" }}>
              {t("sources.embedwave.noProviders")}
            </div>
          ) : null}

          {servers.map((server) => {
            const playing = server.id === currentId;
            return (
              <button
                key={server.id}
                className={
                  "arabic-picker__item" +
                  (playing ? " embedwave-picker__item--current" : "")
                }
                disabled={playing}
                aria-busy={pending?.id === server.id}
                aria-disabled={playing || loading}
                onClick={() => pick(server)}
              >
                <div className="arabic-picker__meta">
                  <span className="arabic-picker__title">
                    {server.label}
                    {pending?.id === server.id && <span role="status"> · {t("sources.embedwave.pending")}</span>}
                    {playing ? (
                      <span className="embedwave-picker__now">
                        {t("sources.embedwave.playing")}
                      </span>
                    ) : null}
                  </span>
                </div>
              </button>
            );
          })}
        </div>

        <div className="blocked-modal-footer">
          <span />
          <button className="btn btn-ghost" onClick={onClose}>
            {t("sources.picker.cancel")}
          </button>
        </div>
      </div>
    </div>, document.body,
  );
}
