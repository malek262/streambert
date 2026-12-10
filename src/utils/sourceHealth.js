// ── Source health (persistence) ──────────────────────────────────────────────
// Wraps the pure state machine in sourceHealthState.mjs with localStorage, so
// a provider that keeps failing stays marked unavailable across restarts.

import { storage } from "./storage";
import {
  failureCount,
  isUnavailable,
  prune,
  recordFailure,
  recordSuccess,
} from "./sourceHealthState.mjs";

const KEY = "sourceHealthCache";

function read() {
  const state = storage.get(KEY);
  return state && typeof state === "object" ? state : {};
}

function write(state) {
  storage.set(KEY, prune(state));
}

export function recordSourceFailure(sourceId, reason = null) {
  const next = recordFailure(read(), sourceId, Date.now(), reason);
  write(next);
  return next[sourceId] || null;
}

export function recordSourceSuccess(sourceId) {
  const next = recordSuccess(read(), sourceId, Date.now());
  write(next);
  return next[sourceId] || null;
}

export function isSourceUnavailable(sourceId) {
  return isUnavailable(read(), sourceId, Date.now());
}

export function sourceFailureCount(sourceId) {
  return failureCount(read(), sourceId);
}

/** Clear one source's record so the user can try it again right away. */
export function resetSourceHealth(sourceId) {
  const state = read();
  if (!state[sourceId]) return;
  const next = { ...state };
  delete next[sourceId];
  write(next);
}
