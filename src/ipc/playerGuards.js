// ── Player guards ────────────────────────────────────────────────────────────
// Small script injected into every frame of a player WebContents.
//
// Why: several embed providers hijack the first click by calling window.open()
// and only release their click shield once that call "succeeds". We deny
// popups in the main process, so window.open() returns null, the shield stays
// up and the player ignores every mouse click while keyboard shortcuts keep
// working. Returning an inert stub keeps the page logic happy without opening
// anything. Popups stay blocked: nothing is ever created.
//
// The stub is intentionally inert (no navigation, no DOM writes).

const GUARD_JS = `
(() => {
  if (window.__streambertPopupStub) return;
  window.__streambertPopupStub = true;
  const makeStub = () => {
    const stub = {
      closed: false,
      opener: null,
      focus() {},
      blur() {},
      close() { stub.closed = true; },
      postMessage() {},
      print() {},
      alert() {},
      confirm() { return false; },
      prompt() { return null; },
      location: {
        href: "about:blank",
        replace() {},
        assign() {},
        reload() {},
      },
      document: { write() {}, writeln() {}, open() {}, close() {} },
    };
    return stub;
  };
  try {
    Object.defineProperty(window, "open", {
      configurable: true,
      writable: true,
      value: () => makeStub(),
    });
  } catch (e) {
    try { window.open = () => makeStub(); } catch (err) {}
  }
})();
`;

function applyToAllFrames(wc) {
  try {
    if (!wc || wc.isDestroyed()) return;
    const frames = wc.mainFrame?.framesInSubtree ?? [];
    for (const frame of frames) {
      try {
        frame.executeJavaScript(GUARD_JS).catch(() => {});
      } catch {}
    }
  } catch {}
}

/**
 * Attach the guards to a player webContents (webview guest or pop-out window).
 */
function attach(wc) {
  if (!wc || wc.isDestroyed()) return;
  const apply = () => applyToAllFrames(wc);
  wc.on("dom-ready", apply);
  wc.on("did-frame-navigate", () => applyToAllFrames(wc));
  wc.on("did-navigate-in-page", apply);
}

module.exports = { attach, GUARD_JS };
