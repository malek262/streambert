// ── Provider server preference ───────────────────────────────────────────────
// Multi-server providers let the viewer pick a server inside their own player
// (for a different audio track, quality or language). That choice lives in the
// provider's page, so it used to be lost on the next episode.
//
// BingeAPI documents both halves of the fix:
//   • the `serverchange` postMessage event reports the active server's name,
//     including for the first server;
//   • the `servers=<numbers>` URL option tries those servers first.
//
// This module maps names to numbers and builds the parameter; the persistence
// lives in sourceServerStore.js. Pure module so `node --test` can import it.

// BingeAPI server numbers, from https://bingeapi.com/docs/#servers
export const BINGEAPI_SERVERS = Object.freeze({
  aldebaran: 81,
  sirius: 80,
  tarazed: 94,
  markab: 85,
  yildun: 87,
  vega: 86,
  mira: 93,
  wezen: 84,
  fomalhaut: 82,
  nashira: 88,
  botein: 92,
  ogma: 91,
  regulus: 95,
});

const SERVER_NUMBERS = {
  bingeapi: BINGEAPI_SERVERS,
};

/** Server number for a provider server name, or null when unknown. */
export function serverNumberFor(sourceId, name) {
  const table = SERVER_NUMBERS[sourceId];
  if (!table || typeof name !== "string") return null;
  const key = name.trim().toLowerCase();
  return Object.prototype.hasOwnProperty.call(table, key) ? table[key] : null;
}

/** `servers=` value for a provider server name, or null. */
export function serversParamFor(sourceId, name) {
  const number = serverNumberFor(sourceId, name);
  return number == null ? null : String(number);
}

/** Storage key of a preference: per source *and* title, so it carries to the
 *  next episode of the same show but not to unrelated titles. */
export function preferredServerKey(sourceId, mediaKey) {
  return `${sourceId}:${mediaKey}`;
}
