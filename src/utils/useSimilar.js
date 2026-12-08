import { useEffect, useRef, useState } from "react";
import { fetchDiscover, getTmdbLanguage, tmdbFetch } from "./api";
import { storage } from "./storage";
import {
  buildSignature,
  discoverQueries,
  mergeSimilar,
  pickGenreIds,
} from "./similarity.mjs";

const CACHE_KEY = "streambert_similarCache";
// Bumped when the ranking changes, so a cached v1 list is not reused.
const CACHE_VERSION = 2;
const TTL = 7 * 24 * 60 * 60 * 1000;
const MAX_ENTRIES = 300;
const MIN_RESULTS = 12;

let _cache = null;
let _timer = null;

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

function flushCache() {
  try {
    const entries = Object.entries(readCache());
    if (entries.length > MAX_ENTRIES) {
      entries.sort((a, b) => (b[1].ts || 0) - (a[1].ts || 0));
      _cache = Object.fromEntries(entries.slice(0, MAX_ENTRIES));
    }
    storage.set(CACHE_KEY, _cache);
  } catch {
    /* best effort */
  }
}

function writeEntry(key, data) {
  const cache = readCache();
  cache[key] = { ts: Date.now(), data };
  if (!_timer) {
    _timer = setTimeout(() => {
      _timer = null;
      flushCache();
    }, 800);
  }
}

const withType = (items, type) =>
  (items || []).map((item) => ({ ...item, media_type: type }));

/** A metadata request must never sink the whole shelf. */
const safe = async (run) => {
  try {
    return await run();
  } catch {
    return null;
  }
};

/**
 * Candidates for "More like this".
 *
 * TMDB's own recommendations stay the primary signal. On top of them, the
 * source title's signature (keywords, directors / creators, genres) widens the
 * pool with discover queries, and everything is ranked together — so a title
 * that shares a director *and* a keyword outranks a loosely related
 * recommendation. Every extra request is optional: if one fails, the shelf
 * falls back to what the other sources returned.
 */
async function fetchSimilar(type, id, apiKey, item) {
  const kind = type === "tv" ? "tv" : "movie";
  const own = Number(id);

  const [recommendations, keywords, credits] = await Promise.all([
    safe(() => tmdbFetch(`/${kind}/${id}/recommendations`, apiKey)),
    safe(() => tmdbFetch(`/${kind}/${id}/keywords`, apiKey)),
    safe(() => tmdbFetch(`/${kind}/${id}/credits`, apiKey)),
  ]);

  const signature = buildSignature({ keywords, credits, item });
  const queries = discoverQueries(signature);
  const extra = await Promise.all(
    queries.map((query) => safe(() => fetchDiscover(kind, query.filters, apiKey))),
  );

  const groups = [
    { source: "recommendation", items: withType(recommendations?.results, kind) },
    ...queries.map((query, index) => ({
      source: query.source,
      items: withType(extra[index]?.results, kind),
    })),
  ];
  const options = {
    ownId: own,
    genreIds: signature.genreIds,
    language: signature.language,
  };

  let merged = mergeSimilar(groups, options);

  // Still thin: TMDB's "similar" list is the last resort, as before.
  if (merged.length < MIN_RESULTS) {
    const similar = await safe(() => tmdbFetch(`/${kind}/${id}/similar`, apiKey));
    merged = mergeSimilar(
      [...groups, { source: "similar", items: withType(similar?.results, kind) }],
      options,
    );
  }

  return merged;
}

/**
 * "More like this" for a detail page.
 * @param {object} item the source title, when the caller already has it (its
 *                      genres and language feed the ranking without a request)
 * @returns {{items: Array, loading: boolean}}
 */
export function useSimilar(
  type,
  id,
  apiKey,
  { enabled = true, limit = 18, item = null } = {},
) {
  const [state, setState] = useState({ items: [], loading: false });

  // The item object is re-created on every render; only its content matters.
  const itemRef = useRef(item);
  itemRef.current = item;
  const itemSignal = item
    ? `${item.id}|${pickGenreIds(item).join(",")}|${item.original_language || ""}`
    : "";

  useEffect(() => {
    if (!enabled || !id || !apiKey) {
      setState({ items: [], loading: false });
      return undefined;
    }
    const key = `${type}_${id}_${getTmdbLanguage()}_v${CACHE_VERSION}`;
    const entry = readCache()[key];
    if (entry && Date.now() - (entry.ts || 0) <= TTL) {
      setState({ items: (entry.data || []).slice(0, limit), loading: false });
      return undefined;
    }

    let cancelled = false;
    setState({ items: [], loading: true });
    fetchSimilar(type, id, apiKey, itemRef.current)
      .then((items) => {
        if (cancelled) return;
        writeEntry(key, items);
        setState({ items: items.slice(0, limit), loading: false });
      })
      .catch(() => {
        if (!cancelled) setState({ items: [], loading: false });
      });

    return () => {
      cancelled = true;
    };
  }, [type, id, apiKey, enabled, limit, itemSignal]);

  return state;
}

/** Drop the recommendation cache (Settings → clear cache). */
export function clearSimilarCache() {
  const cache = readCache();
  for (const key of Object.keys(cache)) delete cache[key];
  try {
    storage.remove(CACHE_KEY);
  } catch {
    /* best effort */
  }
}
