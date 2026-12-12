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
// Reporting is deliberately redundant. The console is the fastest channel, but
// a provider may replace every console method with a stub (measured on
// bingeapi.st: `console.log` is `function(){}`), and then nothing the page
// prints ever reaches the app. So the signal goes out through every console
// method, and the main process also polls the frames' own state: a change is
// reported whichever channel notices it first.

const SIGNAL_PREFIX = "__streambert_fs:";
/** How often the frames' own fullscreen state is read back. */
const POLL_MS = 900;

const BRIDGE_JS = `
(() => {
  if (window.__streambertFullscreen) return;
  const state = (window.__streambertFullscreen = {
    element: null,
    active: false,
    sync: null,
    // When this frame last changed its mind. A guest has several frames (ads,
    // embeds) and only the most recent transition is the truth: a frame the
    // host merely told "you are fullscreen" must never outvote the frame that
    // just asked to leave.
    at: 0,
  });

  // Every console method, not just the first one that exists: a page that
  // stubs \`log\` would otherwise swallow the report.
  const signal = (want) => {
    const message = "${SIGNAL_PREFIX}" + (want ? "enter" : "exit");
    const c = window.console;
    if (!c) return;
    for (const name of ["log", "info", "warn", "error", "debug", "trace", "dir"]) {
      try {
        const fn = c[name];
        if (typeof fn === "function") fn.call(c, message);
      } catch (e) {}
    }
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
    state.at = Date.now();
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
  // leaving fullscreen for any other reason), and when a frame is re-injected
  // while the app is already fullscreen.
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

  // Esc has to work from inside the guest: when the app fullscreens the window
  // itself the browser does not see the key, and a player that only toggles
  // through its own button would leave the viewer stuck.
  try {
    window.addEventListener("keydown", (event) => {
      if (!state.active || event.key !== "Escape") return;
      const doc = document;
      const exit = doc.exitFullscreen || doc.webkitExitFullscreen;
      if (typeof exit === "function") exit.call(doc);
    }, true);
  } catch (e) {}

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

/** Reads a frame's own view of fullscreen; null when the bridge is not there. */
const STATE_JS = `(() => {
  const state = window.__streambertFullscreen;
  if (!state) return null;
  return { active: !!state.active, at: Number(state.at) || 0, owns: !!state.element };
})()`;

/** Tells a freshly injected frame that the app is already fullscreen. */
const SYNC_JS = `(() => {
  const state = window.__streambertFullscreen;
  if (state && typeof state.sync === "function") state.sync(true);
  return true;
})()`;

function framesOf(wc) {
  try {
    return wc?.mainFrame?.framesInSubtree ?? [];
  } catch {
    return [];
  }
}

function liveFrames(wc) {
  return framesOf(wc).filter((frame) => {
    try {
      return !frame.isDestroyed?.() && !frame.detached;
    } catch {
      return false;
    }
  });
}

/**
 * Inject the bridge into every frame of a guest.
 * @param {object} wc the guest WebContents
 * @param {boolean} [want] the state the app is currently in; a frame that is
 *   (re)injected while the app is fullscreen is told so, so a server switch
 *   does not look like a request to leave fullscreen.
 */
function applyToAllFrames(wc, want = false) {
  try {
    if (!wc || wc.isDestroyed()) return;
    for (const frame of liveFrames(wc)) {
      try {
        frame.executeJavaScript(BRIDGE_JS).catch(() => {});
        if (want) frame.executeJavaScript(SYNC_JS).catch(() => {});
      } catch {}
    }
  } catch {}
}

/**
 * Read the frames' own fullscreen state.
 * @returns {Promise<{active: boolean, known: boolean}>} `known` is false while
 *   no frame carries the bridge (a navigation in flight), so a reload cannot be
 *   mistaken for a request to leave fullscreen.
 */
async function readState(wc) {
  let latest = null;
  let known = false;
  for (const frame of liveFrames(wc)) {
    try {
      const value = await frame.executeJavaScript(STATE_JS);
      if (!value || typeof value !== "object") continue;
      known = true;
      // The most recent transition wins; a tie goes to the frame that owns
      // the fullscreen element (a real request rather than a host sync).
      if (
        !latest ||
        value.at > latest.at ||
        (value.at === latest.at && value.owns && !latest.owns)
      ) {
        latest = value;
      }
    } catch {
      // a frame that cannot be read says nothing either way
    }
  }
  return { active: !!latest?.active, known };
}

/**
 * Attach the bridge to a player webContents.
 * @param {object} wc the guest WebContents
 * @param {(want: boolean) => void} [onRequest] called when the guest asks to
 *   enter (true) or leave (false) fullscreen
 * @param {{pollMs?: number}} [options]
 * @returns {{poll: () => Promise<object>, stop: () => void}}
 */
function attach(wc, onRequest, { pollMs = POLL_MS } = {}) {
  if (!wc || wc.isDestroyed()) return { poll: async () => ({ active: false, known: false }), stop() {} };

  let last = false;
  let timer = null;
  const emit = (want) => {
    const next = !!want;
    if (next === last) return;
    last = next;
    onRequest?.(next);
  };

  const apply = () => applyToAllFrames(wc, last);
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
    emit(message.slice(SIGNAL_PREFIX.length) === "enter");
  });

  const poll = async () => {
    const state = await readState(wc);
    if (state.known) emit(state.active);
    return state;
  };

  if (pollMs > 0) {
    timer = setInterval(() => {
      poll().catch(() => {});
    }, pollMs);
    if (typeof timer?.unref === "function") timer.unref();
  }

  const stop = () => {
    if (timer) clearInterval(timer);
    timer = null;
  };
  wc.once?.("destroyed", stop);

  return { poll, stop };
}

module.exports = {
  attach,
  applyToAllFrames,
  readState,
  BRIDGE_JS,
  SIGNAL_PREFIX,
  POLL_MS,
};
