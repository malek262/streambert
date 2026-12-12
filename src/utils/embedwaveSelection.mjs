// ── Selection state rules shared by the VOD player pages ─────────────────────
// Two questions the Movie/TV pages ask while a native EmbedWave stream is being
// resolved, kept here so they can be tested without React or Electron:
//
//   * Is a provider row an explicit retry? A provider that only timed out, was
//     skipped for budget, never answered, or is cooling down is still worth a
//     fresh explicit request from the viewer.
//   * Does a guest load event say anything about the stream? While an async
//     resolver runs (and after a pick starts), the webview sits on about:blank.
//     That load must not dismiss the loading screen.
//
// Pure module: no DOM, no network, no Electron.

/** Statuses that mean "not this sweep", not "never again". */
export const PROVIDER_RETRY_STATUSES = new Set([
  "cooldown",
  "timeout",
  "skipped",
  "pending",
  "error",
  "empty",
]);

/** Console prefix the local player page uses for a quality switch. */
export const QUALITY_SIGNAL_PREFIX = "__streambert_quality:";

let autoRequestCounter = 0;

/**
 * A unique id for one automatic EmbedWave sweep. Echoed back in progress
 * events so a page can drop answers that belong to an older request.
 * @returns {string}
 */
export function createAutoRequestId() {
  autoRequestCounter = (autoRequestCounter + 1) % Number.MAX_SAFE_INTEGER;
  return `auto-${Date.now().toString(36)}-${autoRequestCounter.toString(36)}`;
}

/**
 * The slot announced by `__streambert_quality:<slot>`, or null for any other
 * console line. The slot is an index into the qualities array the resolver
 * returned for the current stream.
 * @param {string} message
 * @returns {number|null}
 */
export function parseQualitySignal(message) {
  if (typeof message !== "string" || !message.startsWith(QUALITY_SIGNAL_PREFIX)) {
    return null;
  }
  const raw = message.slice(QUALITY_SIGNAL_PREFIX.length).trim();
  if (!/^\d+$/.test(raw)) return null;
  const slot = Number(raw);
  return Number.isSafeInteger(slot) ? slot : null;
}

/**
 * True only for the local player page served by the app's own 127.0.0.1
 * server. Used to scope guest console signals to the stream we started.
 * @param {string} value
 * @returns {boolean}
 */
export function isLocalPlaybackUrl(value) {
  if (typeof value !== "string" || !value) return false;
  try {
    const url = new URL(value);
    return (
      url.protocol === "http:" &&
      url.hostname === "127.0.0.1" &&
      url.pathname.startsWith("/player")
    );
  } catch {
    return false;
  }
}

/**
 * Whether the webview is still showing exactly the local player page this
 * resolution started. about:blank and any other navigation are rejected.
 * @param {string} currentUrl
 * @param {string|null} resolvedUrl
 * @returns {boolean}
 */
export function samePlaybackLocation(currentUrl, resolvedUrl) {
  if (!resolvedUrl) return false;
  return currentUrl === resolvedUrl && isLocalPlaybackUrl(resolvedUrl);
}

/**
 * A provider the viewer may retry explicitly even though the last automatic
 * sweep could not use it.
 * @param {object|null} provider entry as `resolve-embedwave-source` reports it
 * @returns {boolean}
 */
export function providerNeedsRetry(provider) {
  if (!provider) return false;
  return Boolean(provider.unavailable) || PROVIDER_RETRY_STATUSES.has(provider.status);
}

/**
 * Whether a `did-finish-load` event belongs to the stream the resolver chose.
 * @param {{asyncSource?: boolean, hasResolvedUrl?: boolean, guestUrl?: string}} state
 * @returns {boolean} false for the blank guest page an async source loads first
 */
export function guestLoadCounts({
  asyncSource = false,
  hasResolvedUrl = false,
  guestUrl = "",
} = {}) {
  if (!asyncSource) return true;
  if (!hasResolvedUrl) return false;
  const url = typeof guestUrl === "string" ? guestUrl.trim() : "";
  return Boolean(url) && url !== "about:blank";
}
