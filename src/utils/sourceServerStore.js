// ── Provider server preference (persistence) ────────────────────────────────
// Remembers which server of a multi-server provider the user picked, per title,
// so the next episode opens on the same one.
//
// Two shapes live in the same store:
//   • `name`      — a server the provider itself reported (BingeAPI)
//   • `selection` — a choice the app's own resolver made (EmbedWave): which
//     provider, and which resolution / audio track inside it.

import { storage } from "./storage";
import { preferredServerKey } from "./sourceServers.mjs";

const CACHE_KEY = "sourceServerCache";
const MAX_ENTRIES = 200;

function readStore() {
  const store = storage.get(CACHE_KEY);
  return store && typeof store === "object" ? store : {};
}

function writeStore(store) {
  const keys = Object.keys(store);
  if (keys.length > MAX_ENTRIES) {
    keys
      .sort((a, b) => (store[a].ts || 0) - (store[b].ts || 0))
      .slice(0, keys.length - MAX_ENTRIES)
      .forEach((key) => delete store[key]);
  }
  storage.set(CACHE_KEY, store);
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
  const key = preferredServerKey(sourceId, mediaKey);
  store[key] = { ...(store[key] || {}), name, ts: Date.now() };
  writeStore(store);
}

/**
 * The choice the app's own resolver made for this title.
 * @returns {{provider: string, resolution: number|null, audio: string|null}|null}
 */
export function getPreferredSelection(sourceId, mediaKey) {
  if (!sourceId || !mediaKey) return null;
  const entry = readStore()[preferredServerKey(sourceId, mediaKey)];
  const selection = entry?.selection;
  if (!selection || typeof selection !== "object") return null;
  if (typeof selection.provider !== "string" || !selection.provider) return null;
  return {
    provider: selection.provider,
    resolution: Number.isFinite(Number(selection.resolution))
      ? Number(selection.resolution)
      : null,
    audio: typeof selection.audio === "string" && selection.audio ? selection.audio : null,
  };
}

/** Remember which provider (and which file inside it) the user picked. */
export function setPreferredSelection(sourceId, mediaKey, selection) {
  if (!sourceId || !mediaKey || typeof selection?.provider !== "string") return;
  const store = readStore();
  const key = preferredServerKey(sourceId, mediaKey);
  store[key] = {
    ...(store[key] || {}),
    selection: {
      provider: selection.provider,
      resolution: Number.isFinite(Number(selection.resolution))
        ? Number(selection.resolution)
        : null,
      audio: typeof selection.audio === "string" && selection.audio ? selection.audio : null,
    },
    ts: Date.now(),
  };
  writeStore(store);
}

/** Forget the resolver's choice for this title (auto-pick is restored). */
export function clearPreferredSelection(sourceId, mediaKey) {
  if (!sourceId || !mediaKey) return;
  const store = readStore();
  const key = preferredServerKey(sourceId, mediaKey);
  if (!store[key]?.selection) return;
  const rest = { ...store[key] };
  delete rest.selection;
  // an entry that still carries a provider-reported server name is kept
  if (typeof rest.name === "string" && rest.name) store[key] = rest;
  else delete store[key];
  writeStore(store);
}
