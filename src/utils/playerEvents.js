// ── Provider playback events (React hook) ────────────────────────────────────
// Listens for postMessage playback events posted by providers that document a
// player API. Returns a reader that yields the same shape as the existing
// webview progress query, or null when there is no fresh event data.

import { useCallback, useEffect, useRef } from "react";
import {
  applyPlayerMessage,
  createProgressState,
  normalizePlayerMessage,
  readProgressState,
} from "./playerEventState.mjs";
import { sourceUsesProgressEvents } from "./playerSources.mjs";

export function usePlayerEvents(sourceId, playing) {
  const stateRef = useRef(null);

  useEffect(() => {
    if (!playing || !sourceUsesProgressEvents(sourceId)) {
      stateRef.current = null;
      return undefined;
    }

    const state = createProgressState();
    stateRef.current = state;

    const onMessage = (event) => {
      const message = normalizePlayerMessage(sourceId, event);
      if (message) applyPlayerMessage(state, message);
    };

    window.addEventListener("message", onMessage);
    return () => {
      window.removeEventListener("message", onMessage);
      stateRef.current = null;
    };
  }, [sourceId, playing]);

  return useCallback(() => readProgressState(stateRef.current), []);
}
