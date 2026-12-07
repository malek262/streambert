// ── Watch-event persistence ──────────────────────────────────────────────────
// Renderer-only glue between the pure event model (utils/watchEvents.mjs) and
// localStorage: loading migrates the three legacy stores once, saving prunes
// the list so the store stays bounded.

import { storage, STORAGE_KEYS } from "./storage";
import { migrateLegacyState, pruneEvents } from "./watchEvents.mjs";

/** Read the event list, migrating legacy history / watched / watchedItems. */
export function loadEvents() {
  const stored = storage.get(STORAGE_KEYS.WATCH_EVENTS);
  if (Array.isArray(stored) && stored.length) return pruneEvents(stored);

  const migrated = migrateLegacyState({
    history: storage.get(STORAGE_KEYS.HISTORY) || [],
    watched: storage.get(STORAGE_KEYS.WATCHED) || {},
    watchedItems: storage.get(STORAGE_KEYS.WATCHED_ITEMS) || {},
  });
  const pruned = pruneEvents(migrated);
  if (pruned.length) storage.set(STORAGE_KEYS.WATCH_EVENTS, pruned);
  return pruned;
}

/**
 * Persist the event list.
 * @returns {Array} the pruned list that was actually written
 */
export function persistEvents(events) {
  const pruned = pruneEvents(events);
  storage.set(STORAGE_KEYS.WATCH_EVENTS, pruned);
  return pruned;
}

/** Wipe every trace of watch data (Settings → clear watch data). */
export function clearWatchEvents() {
  storage.remove(STORAGE_KEYS.WATCH_EVENTS);
  storage.remove(STORAGE_KEYS.HISTORY);
  storage.remove(STORAGE_KEYS.WATCHED);
  storage.remove(STORAGE_KEYS.WATCHED_ITEMS);
  storage.remove(STORAGE_KEYS.WATCH_PROGRESS);
  storage.remove(STORAGE_KEYS.CONTINUE_DISMISSED);
}
