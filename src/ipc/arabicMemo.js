// ── Session cache for the title-resolved tier ────────────────────────────────
// Resolving one episode of a series repeats most of the work of the previous
// one: the search, the title match, the series page and its season list. Those
// answers are stable for a while, so they are kept here for the session and the
// next episode only pays for its own watch page.
//
// The stream itself is never cached: provider tokens are time-bound or bound to
// this machine's address, and a stale one would only produce a dead player.
//
// Memory only, capped, and every entry expires. Nothing is written to disk.

"use strict";

/**
 * @param {object} [options]
 * @param {number} [options.ttl]  how long a value stays fresh, in ms
 * @param {number} [options.max]  how many entries are kept (least recent first out)
 * @param {() => number} [options.now]  clock, for tests
 */
function createMemo({ ttl = 6 * 60 * 60 * 1000, max = 300, now = () => Date.now() } = {}) {
  const entries = new Map();
  const inflight = new Map();

  function get(key, ttlOverride = ttl) {
    const entry = entries.get(key);
    if (!entry) return undefined;
    if (now() - entry.at > ttlOverride) {
      entries.delete(key);
      return undefined;
    }
    // Touch it so the cap drops the least recently used entry, not this one.
    entries.delete(key);
    entries.set(key, entry);
    return entry.value;
  }

  function set(key, value) {
    if (value === undefined) return;
    if (entries.has(key)) entries.delete(key);
    entries.set(key, { at: now(), value });
    while (entries.size > max) {
      const oldest = entries.keys().next().value;
      entries.delete(oldest);
    }
  }

  /**
   * `fn` runs once per key while it is in flight, so two pages asking for the
   * same series at the same time make one request. A rejected call caches
   * nothing: the next attempt tries again.
   */
  function wrap(key, fn, { ttl: ttlOverride } = {}) {
    const hit = get(key, ttlOverride);
    if (hit !== undefined) return Promise.resolve(hit);
    const running = inflight.get(key);
    if (running) return running;
    const promise = (async () => {
      try {
        const value = await fn();
        set(key, value);
        return value;
      } finally {
        inflight.delete(key);
      }
    })();
    inflight.set(key, promise);
    return promise;
  }

  return {
    get,
    set,
    wrap,
    remove(key) {
      entries.delete(key);
    },
    clear() {
      entries.clear();
      inflight.clear();
    },
    get size() {
      return entries.size;
    },
  };
}

module.exports = { createMemo };
