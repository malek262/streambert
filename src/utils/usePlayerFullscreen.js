// The app owns fullscreen: a guest's own fullscreen button reaches the app
// through the main process (src/ipc/fullscreenBridge.js) and is reported here,
// so the wrapper is what gets fullscreened and the app's own overlays stay on
// top of the picture. When the browser refuses to fullscreen the host element
// (it can, when the host frame has no user gesture of its own), the window
// itself goes fullscreen instead of leaving the player enlarged inside a
// windowed app.
import { useEffect, useState } from "react";

const guestIdOf = (wrap) => {
  try {
    return wrap?.querySelector?.("webview")?.getWebContentsId?.() ?? null;
  } catch {
    return null;
  }
};

/**
 * @param {{active: boolean, wrapRef: {current: HTMLElement|null}}} options
 * @returns {boolean} whether the player is fullscreen
 */
export default function usePlayerFullscreen({ active, wrapRef }) {
  const [fullscreen, setFullscreen] = useState(false);

  useEffect(() => {
    if (!active) return undefined;
    const api = window.electron;
    if (!api) return undefined;

    const mark = (on) => {
      setFullscreen(on);
      if (on) document.documentElement.setAttribute("data-player-fullscreen", "1");
      else document.documentElement.removeAttribute("data-player-fullscreen");
    };
    const syncGuest = (on) => {
      const id = guestIdOf(wrapRef.current);
      if (id != null) api.syncGuestFullscreen?.({ webContentsId: id, active: on });
    };

    const enter = () => {
      const wrap = wrapRef.current;
      if (wrap && typeof wrap.requestFullscreen === "function") {
        try {
          const result = wrap.requestFullscreen();
          if (result && typeof result.then === "function") {
            result
              .then(() => mark(true))
              .catch(() => {
                api.setWindowFullscreen?.(true);
                mark(true);
              });
            return;
          }
          mark(true);
          return;
        } catch {
          // fall through to the window
        }
      }
      api.setWindowFullscreen?.(true);
      mark(true);
    };
    const leave = () => {
      if (document.fullscreenElement) {
        document.exitFullscreen?.();
        return;
      }
      api.setWindowFullscreen?.(false);
      mark(false);
    };

    // Esc pressed in the app's own UI while the window is fullscreen (the
    // browser only handles it for its own element fullscreen).
    const onKey = (event) => {
      if (event.key !== "Escape" || event.repeat) return;
      if (!document.fullscreenElement && !document.documentElement.hasAttribute("data-player-fullscreen")) return;
      leave();
    };
    document.addEventListener("keydown", onKey, true);

    const requestH = api.onWebviewFullscreenRequest?.(({ want }) => {
      if (!wrapRef.current) return;
      if (want) {
        if (document.fullscreenElement === wrapRef.current) return;
        enter();
      } else leave();
    });
    const enterH = api.onWebviewEnterFullscreen?.(() => mark(true));
    const leaveH = api.onWebviewLeaveFullscreen?.(() => leave());
    // The window left fullscreen without the guest asking (Esc, the window
    // manager): follow it and tell the guest.
    const windowH = api.onWindowFullscreenChanged?.(({ active: on }) => {
      if (!on && document.fullscreenElement) {
        document.exitFullscreen?.();
        return;
      }
      mark(on);
      syncGuest(on);
    });

    return () => {
      document.removeEventListener("keydown", onKey, true);
      if (requestH) api.offWebviewFullscreenRequest?.(requestH);
      if (enterH) api.offWebviewEnterFullscreen?.(enterH);
      if (leaveH) api.offWebviewLeaveFullscreen?.(leaveH);
      if (windowH) api.offWindowFullscreenChanged?.(windowH);
      document.documentElement.removeAttribute("data-player-fullscreen");
    };
  }, [active, wrapRef]);

  // The host element is fullscreened by the browser: follow it and tell the
  // guest's frames what the host did.
  useEffect(() => {
    const onChange = () => {
      const on = !!document.fullscreenElement;
      setFullscreen(on);
      if (on) document.documentElement.setAttribute("data-player-fullscreen", "1");
      else document.documentElement.removeAttribute("data-player-fullscreen");
      const id = guestIdOf(wrapRef.current);
      if (id != null) window.electron?.syncGuestFullscreen?.({ webContentsId: id, active: on });
    };
    document.addEventListener("fullscreenchange", onChange);
    return () => document.removeEventListener("fullscreenchange", onChange);
  }, [wrapRef]);

  return fullscreen;
}
