// The app owns fullscreen: a guest's own fullscreen button reaches the app
// through the main process (src/ipc/fullscreenBridge.js) and is reported here,
// so the wrapper is what gets fullscreened and the app's own overlays stay on
// top of the picture.
import { useEffect, useState } from "react";

/**
 * @param {{active: boolean, wrapRef: {current: HTMLElement|null},
 *          guestIdRef?: {current: number|null}}} options
 * @returns {boolean} whether the player wrapper is fullscreen
 */
export default function usePlayerFullscreen({ active, wrapRef, guestIdRef = null }) {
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

    const requestH = api.onWebviewFullscreenRequest?.(({ want }) => {
      const wrap = wrapRef.current;
      if (!wrap) return;
      if (!want) {
        if (document.fullscreenElement) document.exitFullscreen?.();
        else mark(false);
        return;
      }
      if (document.fullscreenElement === wrap) return;
      if (typeof wrap.requestFullscreen !== "function") {
        mark(true);
        return;
      }
      try {
        const result = wrap.requestFullscreen();
        if (result && typeof result.then === "function") {
          result.then(() => mark(true)).catch(() => mark(true));
        } else mark(true);
      } catch {
        mark(true);
      }
    });
    const enterH = api.onWebviewEnterFullscreen?.(() => mark(true));
    const leaveH = api.onWebviewLeaveFullscreen?.(() => {
      mark(false);
      if (document.fullscreenElement) document.exitFullscreen?.();
    });

    return () => {
      if (requestH) api.offWebviewFullscreenRequest?.(requestH);
      if (enterH) api.offWebviewEnterFullscreen?.(enterH);
      if (leaveH) api.offWebviewLeaveFullscreen?.(leaveH);
      document.documentElement.removeAttribute("data-player-fullscreen");
    };
  }, [active, wrapRef]);

  // Esc and any other way out of fullscreen is the browser's: follow it, and
  // tell the guest's frames what the host did.
  useEffect(() => {
    const onChange = () => {
      const on = !!document.fullscreenElement;
      setFullscreen(on);
      if (on) document.documentElement.setAttribute("data-player-fullscreen", "1");
      else document.documentElement.removeAttribute("data-player-fullscreen");
      const id =
        guestIdRef?.current ??
        wrapRef.current?.querySelector?.("webview")?.getWebContentsId?.() ??
        null;
      if (id != null) window.electron?.syncGuestFullscreen?.({ webContentsId: id, active: on });
    };
    document.addEventListener("fullscreenchange", onChange);
    return () => document.removeEventListener("fullscreenchange", onChange);
  }, [guestIdRef, wrapRef]);

  return fullscreen;
}
