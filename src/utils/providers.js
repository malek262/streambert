import { useEffect, useState } from "react";
import { normalizeProviderName, providerBrand } from "./providerNames.mjs";
import { tmdbFetch } from "./api";
import { getRatingCountry } from "./ageRating";
import { storage } from "./storage";

// ── Streaming providers and TV networks ─────────────────────────────────────
// A series belongs to a network (Netflix, Apple TV+, HBO…); a film is watched
// on a provider. Both come from TMDB, one request per title, and both are
// cached for a week and shared across the session: a row of cards asks once
// per title, never again, and a card can read the answer without any container
// having to pass it down.

const CACHE_KEY = "providersCache";
const TTL = 7 * 24 * 60 * 60 * 1000;
const CONCURRENCY = 4;
const MAX_LOGOS = 3;

let _cache = null;
let _apiKey = null;
let _running = 0;
let _queue = [];
const _pending = new Set();
const _subscribers = new Set();

/** The store needs the TMDB key; the app configures it once. */
export function configureProviders(apiKey) {
  _apiKey = apiKey || null;
}

function readCache() {
  if (_cache) return _cache;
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
  return item.media_type === "tv" ? `tv_${item.id}` : `movie_${item.id}_${getRatingCountry(storage)}`;
};

const toLogo = (entry) => {
  const name = normalizeProviderName(entry?.provider_name ?? entry?.name ?? "");
  return {
    id: entry?.provider_id ?? entry?.id ?? null,
    name,
    logo: entry?.logo_path ?? null,
  };
};

/** Keep the first entry of every brand, in the order TMDB ranked them. */
function uniqueBrands(entries) {
  const seen = new Set();
  const out = [];
  for (const entry of entries) {
    const logo = toLogo(entry);
    const brand = providerBrand(logo.name);
    if (!brand || seen.has(brand)) continue;
    seen.add(brand);
    out.push(logo);
    if (out.length >= MAX_LOGOS) break;
  }
  return out;
}

async function fetchOne(item, region) {
  if (item.media_type === "tv") {
    const data = await tmdbFetch(`/tv/${item.id}`, _apiKey);
    const logos = uniqueBrands(data?.networks || []);
    return logos.length ? { kind: "network", logos } : null;
  }

  const data = await tmdbFetch(`/movie/${item.id}/watch/providers`, _apiKey);
  const entry = data?.results?.[region];
  if (!entry) return null;
  // Subscription first: renting or buying a film is not where it streams.
  const logos = uniqueBrands([
    ...(entry.flatrate || []),
    ...(entry.free || []),
    ...(entry.ads || []),
  ]);
  return logos.length ? { kind: "provider", logos } : null;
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

/** Ask for a title's providers unless they are known or already in flight. */
export function requestProviders(item) {
  const key = keyOf(item);
  if (!key || !_apiKey || _pending.has(key)) return;
  const cached = readCache()[key];
  if (cached && Date.now() - (cached.ts || 0) <= TTL) return;

  _pending.add(key);
  _queue.push(async () => {
    try {
      const value = await fetchOne(item, getRatingCountry(storage));
      readCache()[key] = { ts: Date.now(), data: value };
      writeCache();
      notify(key);
    } catch {
      // A transient network error says nothing about regional availability.
      notify(key);
    } finally {
      _pending.delete(key);
    }
  });
  pump();
}

/**
 * Providers (or the network) of one title.
 * @returns {{kind: "network"|"provider", logos: Array<{id, name, logo}>}|null}
 */
export function useItemProviders(item) {
  const key = keyOf(item);
  const [, setTick] = useState(0);

  useEffect(() => {
    if (!key) return undefined;
    requestProviders(item);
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
