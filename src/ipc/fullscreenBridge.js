// ── Fullscreen bridge (player guests) ────────────────────────────────────────
// The app owns fullscreen. The player wrapper is fullscreened by the host page,
// so everything the app draws over the provider's video stays visible: the
// Next Up prompt, the skip buttons, the subtitle layer and its panel.
//
// A provider that fullscreens its own <video> through the Fullscreen API puts
// that video in the window's top layer, and the host page's overlays disappear
// behind it. So every frame of a player guest gets this script: the Fullscreen
// API is wrapped, the request is reported to the main process, and the frame is
// told what the host did. A player that reads document.fullscreenElement or
// listens for fullscreenchange therefore still behaves correctly.
//
// The report travels as a console message: a guest has no preload and no IPC,
// and console output is not governed by the page's CSP.

const SIGNAL_PREFIX = "__streambert_fs:";

const BRIDGE_JS = `
(() => {
  if (window.__streambertFullscreen) return;
  const state = (window.__streambertFullscreen = {
    element: null,
    active: false,
    sync: null,
  });

  const signal = (want) => {
    try {
      const c = window.console;
      const fn = c && (c.log || c.info || c.warn || c.error);
      if (typeof fn === "function")
        fn.call(c, "${SIGNAL_PREFIX}" + (want ? "enter" : "exit"));
    } catch (e) {}
  };

  const emit = () => {
    for (const type of ["fullscreenchange", "webkitfullscreenchange"]) {
      try {
        document.dispatchEvent(new Event(type));
      } catch (e) {}
    }
  };

  const setActive = (active, element) => {
    state.active = active;
    state.element = active ? element || state.element : null;
    emit();
  };

  // The page's own fullscreen UI reads these properties.
  for (const prop of ["fullscreenElement", "webkitFullscreenElement"]) {
    try {
      Object.defineProperty(document, prop, {
        configurable: true,
        get: () => (state.active ? state.element : null),
      });
    } catch (e) {}
  }

  // Called by the host when its own fullscreen state changes (Esc, or the app
  // leaving fullscreen for any other reason).
  state.sync = (active) => {
    const next = !!active;
    if (state.active === next) return;
    setActive(next, next ? state.element : null);
  };

  const wrap = (proto, name, want) => {
    try {
      const original = proto && proto[name];
      if (typeof original !== "function" || original.__streambertWrapped) return;
      const wrapped = function () {
        try {
          if (want) {
            if (!state.active) {
              setActive(true, this);
              signal(true);
            }
          } else if (state.active) {
            setActive(false, null);
            signal(false);
          }
        } catch (e) {}
        return Promise.resolve();
      };
      wrapped.__streambertWrapped = true;
      proto[name] = wrapped;
    } catch (e) {}
  };

  wrap(Element.prototype, "requestFullscreen", true);
  wrap(Element.prototype, "webkitRequestFullscreen", true);
  wrap(Element.prototype, "webkitRequestFullScreen", true);
  wrap(Element.prototype, "mozRequestFullScreen", true);
  wrap(Element.prototype, "msRequestFullscreen", true);
  wrap(Document.prototype, "exitFullscreen", false);
  wrap(Document.prototype, "webkitExitFullscreen", false);
  wrap(Document.prototype, "webkitCancelFullScreen", false);
  wrap(Document.prototype, "mozCancelFullScreen", false);
  wrap(Document.prototype, "msExitFullscreen", false);
})();
`;

function applyToAllFrames(wc) {
  try {
    if (!wc || wc.isDestroyed()) return;
    const frames = wc.mainFrame?.framesInSubtree ?? [];
    for (const frame of frames) {
      try {
        if (frame.isDestroyed?.() || frame.detached) continue;
        frame.executeJavaScript(BRIDGE_JS).catch(() => {});
      } catch {}
    }
  } catch {}
}

/**
 * Attach the bridge to a player webContents.
 * @param {object} wc the guest WebContents
 * @param {(want: boolean) => void} [onRequest] called when the guest asks to
 *   enter (true) or leave (false) fullscreen
 */
function attach(wc, onRequest) {
  if (!wc || wc.isDestroyed()) return;
  const apply = () => applyToAllFrames(wc);
  wc.on("dom-ready", apply);
  wc.on("did-frame-navigate", apply);
  wc.on("did-navigate-in-page", apply);
  wc.on("did-frame-finish-load", apply);

  wc.on("console-message", (_event, details, legacyMessage) => {
    let message = null;
    if (details && typeof details === "object") message = details.message;
    else if (typeof legacyMessage === "string") message = legacyMessage;
    if (typeof message !== "string" || !message.startsWith(SIGNAL_PREFIX))
      return;
    onRequest?.(message.slice(SIGNAL_PREFIX.length) === "enter");
  });
}

module.exports = { attach, applyToAllFrames, BRIDGE_JS, SIGNAL_PREFIX };
