// ── Provider server preference (persistence) ────────────────────────────────
// Remembers which server of a multi-server provider the user picked, per title,
// so the next episode opens on the same one.

import { storage } from "./storage";
import { preferredServerKey } from "./sourceServers.mjs";

const CACHE_KEY = "sourceServerCache";
const MAX_ENTRIES = 200;

function readStore() {
  const store = storage.get(CACHE_KEY);
  return store && typeof store === "object" ? store : {};
}

/** @returns {string|null} the remembered server name */
export function getPreferredServer(sourceId, mediaKey) {
  if (!sourceId || !mediaKey) return null;
  const entry = readStore()[preferredServerKey(sourceId, mediaKey)];
  return typeof entry?.name === "string" ? entry.name : null;
}

/** Remember the server the provider reported for this title. */
export function setPreferredServer(sourceId, mediaKey, name) {
  if (!sourceId || !mediaKey || typeof name !== "string" || !name) return;
  const store = readStore();
  store[preferredServerKey(sourceId, mediaKey)] = { name, ts: Date.now() };
  const keys = Object.keys(store);
  if (keys.length > MAX_ENTRIES) {
    keys
      .sort((a, b) => (store[a].ts || 0) - (store[b].ts || 0))
      .slice(0, keys.length - MAX_ENTRIES)
      .forEach((key) => delete store[key]);
  }
  storage.set(CACHE_KEY, store);
}
