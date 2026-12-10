// ── Source health (pure state transitions) ───────────────────────────────────
// Embed providers rotate their domains, so a source that worked last month can
// be dead today. Instead of silently swapping the user to another server, a
// source that keeps failing is marked unavailable in the picker until its
// cooldown expires. Pure module so `node --test` can import it.

/** Consecutive failures before a source is marked unavailable. */
export const FAIL_THRESHOLD = 3;
/** How long a source stays unavailable before it may be tried again. */
export const UNAVAILABLE_MS = 30 * 60 * 1000;

const entry = (state, sourceId) => {
  const current = state?.[sourceId];
  return current && typeof current === "object"
    ? { ...current }
    : { failures: 0, lastFailure: 0, lastSuccess: 0, unavailableUntil: 0, reason: null };
};

/** Record one failed load. Never mutates the input state. */
export function recordFailure(state, sourceId, now = Date.now(), reason = null) {
  if (!sourceId) return state || {};
  const next = { ...(state || {}) };
  const current = entry(next, sourceId);
  current.failures = (Number(current.failures) || 0) + 1;
  current.lastFailure = now;
  current.reason = reason ?? current.reason ?? null;
  if (current.failures >= FAIL_THRESHOLD) {
    current.unavailableUntil = now + UNAVAILABLE_MS;
  }
  next[sourceId] = current;
  return next;
}

/** Record a working load: the failure streak ends. */
export function recordSuccess(state, sourceId, now = Date.now()) {
  if (!sourceId) return state || {};
  const next = { ...(state || {}) };
  const current = entry(next, sourceId);
  current.failures = 0;
  current.lastSuccess = now;
  current.unavailableUntil = 0;
  current.reason = null;
  next[sourceId] = current;
  return next;
}

/** True while the source's cooldown has not expired. */
export function isUnavailable(state, sourceId, now = Date.now()) {
  const until = Number(state?.[sourceId]?.unavailableUntil) || 0;
  return until > now;
}

/** Consecutive failures recorded for a source. */
export function failureCount(state, sourceId) {
  return Number(state?.[sourceId]?.failures) || 0;
}

/** Drop entries that are no longer needed (no cooldown, no recent failure). */
export function prune(state, now = Date.now(), maxAge = 7 * 24 * 60 * 60 * 1000) {
  const next = {};
  for (const [sourceId, value] of Object.entries(state || {})) {
    if (!value || typeof value !== "object") continue;
    const until = Number(value.unavailableUntil) || 0;
    const lastFailure = Number(value.lastFailure) || 0;
    const lastSuccess = Number(value.lastSuccess) || 0;
    if (until > now) {
      next[sourceId] = value;
      continue;
    }
    if (now - Math.max(lastFailure, lastSuccess) < maxAge) next[sourceId] = value;
  }
  return next;
}
