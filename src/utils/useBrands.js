import { useEffect, useState } from "react";
import { pickBrandLogos } from "./brands.mjs";
import { tmdbFetch } from "./api";
import { storage } from "./storage";

// ── Networks and production companies ───────────────────────────────────────
// A series is carried by a network (Netflix, Apple TV+, tvN…), a film is made
// by a company. TMDB lists them on the title endpoint, one request per title.
// The answer is cached for a week and shared across the session: a page asks
// once per title, never again.

const CACHE_KEY = "brandCache";
// The row used to hold watch providers, then production companies only. Those
// entries can never be read again, so they are dropped instead of kept until
// expiry.
const LEGACY_KEYS = ["productionCache", "providersCache"];
const TTL = 7 * 24 * 60 * 60 * 1000;
const CONCURRENCY = 4;

let _cache = null;
let _apiKey = null;
let _running = 0;
let _queue = [];
const _pending = new Set();
const _subscribers = new Set();

/** The store needs the TMDB key; the app configures it once. */
export function configureBrands(apiKey) {
  _apiKey = apiKey || null;
}

function readCache() {
  if (_cache) return _cache;
  try {
    for (const key of LEGACY_KEYS) storage.remove(key);
  } catch {
    /* best effort */
  }
  try {
    const raw = storage.get(CACHE_KEY);
    _cache = raw && typeof raw === "object" ? raw : {};
  } catch {
    _cache = {};
  }
  return _cache;
}

function writeCache() {
  try {
    storage.set(CACHE_KEY, readCache());
  } catch {
    /* best effort */
  }
}

const keyOf = (item) => {
  if (item?.id == null) return null;
  return `brand:${item.media_type === "tv" ? "tv" : "movie"}:${item.id}`;
};

async function fetchOne(item) {
  const type = item.media_type === "tv" ? "tv" : "movie";
  const data = await tmdbFetch(`/${type}/${item.id}`, _apiKey);
  return pickBrandLogos(data, type);
}

function notify(key) {
  for (const listener of _subscribers) listener(key);
}

function pump() {
  while (_running < CONCURRENCY && _queue.length) {
    const job = _queue.shift();
    _running += 1;
    job().finally(() => {
      _running -= 1;
      pump();
    });
  }
}

/** Ask for a title's brands unless they are known or in flight. */
export function requestBrands(item) {
  const key = keyOf(item);
  if (!key || !_apiKey || _pending.has(key)) return;
  const cached = readCache()[key];
  if (cached && Date.now() - (cached.ts || 0) <= TTL) return;

  _pending.add(key);
  _queue.push(async () => {
    try {
      const value = await fetchOne(item);
      readCache()[key] = { ts: Date.now(), data: value };
      writeCache();
      notify(key);
    } catch {
      // A transient network error says nothing about the title itself.
      notify(key);
    } finally {
      _pending.delete(key);
    }
  });
  pump();
}

/**
 * The network of a series, or the production companies of a title.
 * @returns {{kind: "network"|"production", logos: Array<{id, name, logo}>}|null}
 */
export function useTitleBrands(item) {
  const key = keyOf(item);
  const [, setTick] = useState(0);

  useEffect(() => {
    if (!key) return undefined;
    requestBrands(item);
    const listener = (changed) => {
      if (changed === key) setTick((tick) => tick + 1);
    };
    _subscribers.add(listener);
    return () => _subscribers.delete(listener);
    // `item` is re-created on every render; the media key is the real identity.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);

  if (!key) return null;
  const entry = readCache()[key];
  if (!entry || Date.now() - (entry.ts || 0) > TTL) return null;
  return entry.data || null;
}
