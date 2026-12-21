// Native bridge client for the Android TV host.
//
// JS -> native: window.streambertNative.postMessage(json)  (WebViewCompat
//   addWebMessageListener, main frame + packaged origin only)
// native -> JS: window.__STREAMBERT_TV__.receive(json)      (evaluateJavascript
//   on the main frame)
//
// The state lives on a global so the shell bundle (Vite) and the main-process
// bundle (esbuild) share one pending map and one event bus.

const PROTOCOL = 1;
const GLOBAL_KEY = "__STREAMBERT_TV_BRIDGE__";

function createBridge() {
  const pending = new Map();
  const listeners = new Map();
  let nextId = 1;

  const native = () => {
    try {
      return typeof window !== "undefined" ? window.streambertNative : null;
    } catch {
      return null;
    }
  };

  const boot = () => {
    try {
      return (typeof window !== "undefined" && window.__STREAMBERT_TV__?.boot) || null;
    } catch {
      return null;
    }
  };

  function deliver(msg) {
    if (!msg || typeof msg !== "object") return;
    if (msg.v !== PROTOCOL) return;
    if (msg.id) {
      const entry = pending.get(msg.id);
      if (!entry) return;
      pending.delete(msg.id);
      clearTimeout(entry.timer);
      if (msg.ok) {
        entry.resolve(msg.result === undefined ? null : msg.result);
      } else {
        const error = new Error(msg.error?.message || "bridge error");
        error.code = msg.error?.code || "BRIDGE_ERROR";
        error.retryable = !!msg.error?.retryable;
        entry.reject(error);
      }
      return;
    }
    if (msg.event) {
      const set = listeners.get(msg.event);
      if (!set) return;
      for (const fn of [...set]) {
        try {
          fn(msg.data);
        } catch {
          /* a listener must never break the bus */
        }
      }
    }
  }

  const api = {
    protocol: PROTOCOL,

    /** Install the native -> JS receiver and drain whatever queued before. */
    install() {
      const host = typeof window !== "undefined" ? window.__STREAMBERT_TV__ : null;
      if (!host) return false;
      const queued = Array.isArray(host.queue) ? host.queue.splice(0) : [];
      host.receive = deliver;
      queued.forEach(deliver);
      return true;
    },

    boot,

    available() {
      return !!native();
    },

    /** Subscribe to a native event. Returns a disposer. */
    on(event, fn) {
      let set = listeners.get(event);
      if (!set) {
        set = new Set();
        listeners.set(event, set);
      }
      set.add(fn);
      return () => {
        set.delete(fn);
      };
    },

    /**
     * Local bus between the shell bundle and the in-renderer main process
     * (ipcMain handlers pushing events to window.electron.onX listeners).
     */
    emitLocal(channel, payload) {
      const set = listeners.get(`local:${channel}`);
      if (!set) return;
      for (const fn of [...set]) {
        try {
          fn(payload);
        } catch {
          /* a listener must never break the bus */
        }
      }
    },

    onLocal(channel, fn) {
      return api.on(`local:${channel}`, fn);
    },

    /** Request/response call. Rejects with {code} on failure or timeout. */
    call(method, params, { timeoutMs = 30000 } = {}) {
      const target = native();
      if (!target) {
        const error = new Error("native bridge unavailable");
        error.code = "NO_BRIDGE";
        return Promise.reject(error);
      }
      const id = `r-${nextId++}`;
      return new Promise((resolve, reject) => {
        const timer = setTimeout(() => {
          pending.delete(id);
          const error = new Error(`${method} timed out`);
          error.code = "TIMEOUT";
          error.retryable = true;
          reject(error);
        }, timeoutMs);
        pending.set(id, { resolve, reject, timer });
        try {
          target.postMessage(JSON.stringify({ v: PROTOCOL, id, method, params: params || {} }));
        } catch (cause) {
          pending.delete(id);
          clearTimeout(timer);
          const error = new Error(String(cause?.message || cause));
          error.code = "SEND_FAILED";
          reject(error);
        }
      });
    },

    /** Same as call() but resolves to null instead of rejecting. */
    async callSafe(method, params, options) {
      try {
        return await api.call(method, params, options);
      } catch {
        return null;
      }
    },
  };

  return api;
}

const bridge =
  (typeof window !== "undefined" && window[GLOBAL_KEY]) || createBridge();

if (typeof window !== "undefined") window[GLOBAL_KEY] = bridge;

export const installBridge = () => bridge.install();
export const bridgeBoot = () => bridge.boot();
export const bridgeAvailable = () => bridge.available();
export const onNativeEvent = (event, fn) => bridge.on(event, fn);
export const callNative = (method, params, options) => bridge.call(method, params, options);
export const callNativeSafe = (method, params, options) => bridge.callSafe(method, params, options);
export { bridge };
