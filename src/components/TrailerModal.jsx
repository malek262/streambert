import { useCallback, useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { CloseIcon, ExternalLinkIcon } from "./Icons";
import PlayerGuest from "../components/PlayerGuest";

// The renderer is loaded from file://, so a plain embed navigation would carry
// no Referer and YouTube answers with "Error 153". A real navigation referrer
// plus a matching `origin` parameter is what the player requires; `loadURL`
// sets it, `src` cannot.
const EMBED_ORIGIN = "https://github.com";
const EMBED_REFERRER = "https://github.com/malek262/streambert-app";

const embedUrl = (key, autoplay) =>
  `https://www.youtube-nocookie.com/embed/${key}` +
  `?autoplay=${autoplay ? 1 : 0}&mute=0&playsinline=1&rel=0&modestbranding=1` +
  `&iv_load_policy=3&disablekb=1&fs=1&enablejsapi=1` +
  `&origin=${encodeURIComponent(EMBED_ORIGIN)}` +
  `&widget_referrer=${encodeURIComponent(EMBED_REFERRER)}`;

const posterUrl = (key) => `https://i.ytimg.com/vi/${key}/maxresdefault.jpg`;

// The embed page is the guest's top-level document, so its player messages come
// back to the guest window itself. They are forwarded to the host through the
// console, which is the one channel a <webview> exposes.
const BRIDGE_JS = `
(function () {
  if (window.__trailerBridge) return;
  window.__trailerBridge = true;
  window.addEventListener('message', function (event) {
    var data = event.data;
    if (typeof data === 'string') {
      try { data = JSON.parse(data); } catch (error) { return; }
    }
    if (!data || typeof data !== 'object') return;
    if (data.event === 'onError') {
      console.log('__trailer:error:' + (data.info && data.info.code));
    } else if (data.event === 'onReady') {
      console.log('__trailer:ready');
    } else if (data.event === 'onStateChange') {
      console.log('__trailer:state:' + data.info);
    }
  });
  try {
    window.postMessage(
      JSON.stringify({ event: 'listening', id: 'streambert', channel: 'widget' }),
      '*'
    );
  } catch (error) {}
})();
`;

const EMBED_ERRORS = new Set([2, 5, 100, 101, 150, 153]);

/**
 * Trailer player.
 *
 * The modal opens instantly on the trailer's own poster, the embed loads behind
 * it, and any refusal (embedding disabled, video gone, missing referrer) turns
 * into a single "Open on YouTube" action instead of a black box.
 */
export default function TrailerModal({ trailerKey, title, onClose }) {
  const { t } = useTranslation();
  const webviewRef = useRef(null);
  const navigatedRef = useRef(false);
  const [started, setStarted] = useState(false);
  const [failed, setFailed] = useState(false);
  const [stuck, setStuck] = useState(false);

  const openExternal = useCallback(() => {
    window.electron?.openExternal?.(`https://www.youtube.com/watch?v=${trailerKey}`);
  }, [trailerKey]);

  useEffect(() => {
    const handler = (event) => {
      if (event.key === "Escape") onClose();
    };
    window.addEventListener("keydown", handler);
    return () => window.removeEventListener("keydown", handler);
  }, [onClose]);

  useEffect(() => {
    const wv = webviewRef.current;
    if (!wv || failed) return undefined;

    let visible = false;
    navigatedRef.current = false;

    // Showing the guest is what matters; the player messages only drive error
    // detection, so a silent player can never leave a playing trailer hidden.
    const show = () => {
      if (visible) return;
      visible = true;
      setStarted(true);
    };

    const inject = () => {
      try {
        wv.executeJavaScript(BRIDGE_JS).catch(() => {});
      } catch {
        /* guest not attached yet */
      }
    };

    // One navigation only: `dom-ready` fires for every document the guest
    // loads, including the one this call causes.
    const navigate = () => {
      if (navigatedRef.current) return;
      try {
        const loading = wv.loadURL(embedUrl(trailerKey, true), {
          httpReferrer: EMBED_REFERRER,
        });
        navigatedRef.current = true;
        if (loading && typeof loading.catch === "function") {
          loading.catch(() => setFailed(true));
        }
      } catch {
        // Not attached yet: `dom-ready` starts it.
      }
    };

    const onDomReady = () => {
      if (!navigatedRef.current) {
        navigate();
        return;
      }
      // The embed document is parsed. The bridge lives in this document, and
      // the guest can be shown over the poster from here on — waiting for a
      // player message would leave a playing trailer invisible.
      inject();
      show();
    };

    const onFinishLoad = () => {
      if (navigatedRef.current) show();
    };

    // Electron has shipped both shapes for this event: an object carrying
    // `message`, and positional `(event, level, message, …)` arguments.
    const onConsole = (...args) => {
      const first = args[0];
      const message = String(
        (first && typeof first === "object" && first.message) || args[2] || "",
      );
      if (message.startsWith("__trailer:error:")) {
        const code = Number(message.slice("__trailer:error:".length));
        if (EMBED_ERRORS.has(code)) setFailed(true);
        return;
      }
      if (message.startsWith("__trailer:ready") || message.startsWith("__trailer:state:")) {
        show();
      }
    };

    // Blocked ad frames and superseded navigations fail too; only a failed main
    // frame means the trailer itself is gone.
    const onFailLoad = (event) => {
      if (!event?.isMainFrame) return;
      if (event.errorCode === -3) return; // ERR_ABORTED
      setFailed(true);
    };

    // A click inside the embed (channel, "watch on YouTube") must not replace
    // the player with a full page; it opens in the browser instead.
    const onWillNavigate = (event) => {
      const url = String(event?.url || "");
      if (/^https:\/\/(www\.)?youtube(-nocookie)?\.com\/embed\//.test(url)) return;
      event.preventDefault();
      if (/^https?:\/\//.test(url)) window.electron?.openExternal?.(url);
    };

    // A player that never reports in is not necessarily broken, so this only
    // offers the escape hatch instead of hiding the embed.
    const watchdog = setTimeout(() => {
      if (!visible) setStuck(true);
    }, 9000);

    wv.addEventListener("dom-ready", onDomReady);
    wv.addEventListener("did-finish-load", onFinishLoad);
    wv.addEventListener("console-message", onConsole);
    wv.addEventListener("did-fail-load", onFailLoad);
    wv.addEventListener("will-navigate", onWillNavigate);
    // The guest can finish about:blank before this effect runs.
    navigate();
    return () => {
      clearTimeout(watchdog);
      wv.removeEventListener("dom-ready", onDomReady);
      wv.removeEventListener("did-finish-load", onFinishLoad);
      wv.removeEventListener("console-message", onConsole);
      wv.removeEventListener("did-fail-load", onFailLoad);
      wv.removeEventListener("will-navigate", onWillNavigate);
    };
  }, [trailerKey, failed]);

  return (
    <div className="trailer-overlay" onClick={onClose}>
      <div className="trailer-modal" onClick={(event) => event.stopPropagation()}>
        <div className="trailer-modal-header">
          <span className="trailer-modal-title">
            {t("trailer.title", { title })}
          </span>
          <div className="trailer-modal-actions">
            <button
              onClick={openExternal}
              title={t("trailer.openOnYouTube")}
              className="trailer-openbrowser-btn"
            >
              <ExternalLinkIcon size={13} />
              {t("trailer.openOnYouTube")}
            </button>
            <button
              className="trailer-close-btn"
              onClick={onClose}
              title={t("common.close")}
              aria-label={t("common.close")}
            >
              <CloseIcon />
            </button>
          </div>
        </div>

        <div
          className="trailer-embed-wrap"
          style={{ backgroundImage: `url(${posterUrl(trailerKey)})` }}
        >
          {failed ? (
            <div className="trailer-fallback">
              <span className="trailer-fallback__icon">▶</span>
              <span className="trailer-fallback__text">{t("trailer.embedBlocked")}</span>
              <button className="btn btn-primary" onClick={openExternal}>
                <ExternalLinkIcon size={14} />
                {t("trailer.openOnYouTube")}
              </button>
            </div>
          ) : (
            <PlayerGuest
              ref={webviewRef}
              src="about:blank"
              partition="persist:trailer"
              allowpopups="false"
              className={`trailer-webview${started ? " trailer-webview--ready" : ""}`}
            />
          )}

          {!failed && stuck && !started && (
            <div className="trailer-stuck">
              <span>{t("trailer.slowHint")}</span>
              <button className="trailer-stuck__btn" onClick={openExternal}>
                {t("trailer.openOnYouTube")}
              </button>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
