// ── Small persistent cache for the title-resolved source tier ────────────────
// Two things outlive a single resolve: the last-known-good origin of every
// provider and Akwam's sitemap title index (~6 MB of XML, downloaded once a
// day). Both are kept in memory and mirrored to one JSON file per namespace
// inside the app's userData directory; without a directory the cache is
// memory-only, which is what the tests use.

"use strict";

const fs = require("fs");
const path = require("path");

/**
 * @param {object} [options]
 * @param {string|null} [options.dir] directory for the JSON file (null = memory only)
 * @param {string} [options.namespace] file name without extension
 */
function createCache({ dir = null, namespace = "arabic-cache" } = {}) {
  const memory = new Map();
  let loaded = false;
  const file = dir ? path.join(dir, `${namespace}.json`) : null;

  function load() {
    if (loaded) return;
    loaded = true;
    if (!file) return;
    try {
      const parsed = JSON.parse(fs.readFileSync(file, "utf8"));
      if (parsed && typeof parsed === "object") {
        for (const [key, entry] of Object.entries(parsed)) {
          if (entry && typeof entry === "object") memory.set(key, entry);
        }
      }
    } catch {
      // no cache yet, or an unreadable one: start empty
    }
  }

  function persist() {
    if (!file) return;
    try {
      fs.mkdirSync(path.dirname(file), { recursive: true });
      const tmp = `${file}.tmp`;
      fs.writeFileSync(tmp, JSON.stringify(Object.fromEntries(memory)));
      fs.renameSync(tmp, file);
    } catch {
      // a full disk or a read-only profile must not break playback
    }
  }

  return {
    /** @returns {{value: any, at: number}|null} */
    get(key) {
      load();
      const entry = memory.get(key);
      return entry ? { value: entry.value ?? null, at: Number(entry.at) || 0 } : null;
    },
    set(key, value) {
      load();
      if (value === null || value === undefined) {
        if (!memory.delete(key)) return;
      } else {
        memory.set(key, { value, at: Date.now() });
      }
      persist();
    },
    remove(key) {
      load();
      if (memory.delete(key)) persist();
    },
    clear() {
      load();
      memory.clear();
      persist();
    },
  };
}

module.exports = { createCache };
