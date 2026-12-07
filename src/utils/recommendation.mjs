// ── Recommendation v2 ────────────────────────────────────────────────────────
// The old row interleaved TMDB `/recommendations` round-robin with no scoring,
// no diversity control and no explanation. This module adds the three things
// that make a row feel personal, without any server or telemetry:
//
//   1. a local taste profile built from the watch events (genres, decades,
//      languages) with engagement weighting and time decay;
//   2. a scoring function over TMDB candidates (recommendations + similar);
//   3. Maximal Marginal Relevance re-ranking, so the row is not eight action
//      movies in a row, plus a "because you watched X" reason per item.
//
// Pure module (no React, no network) so `node --test` can import it.

import { titleKeyOf } from "./watchedFilter.mjs";

const DAY = 24 * 60 * 60 * 1000;

const clamp01 = (value) => Math.min(1, Math.max(0, Number(value) || 0));

/** Genre ids of an item, from `genres`, `genre_ids` or a TMDB detail payload. */
export function genreIdsOf(item) {
  const out = [];
  for (const genre of item?.genres || []) {
    const id = typeof genre === "number" ? genre : genre?.id;
    if (Number.isFinite(Number(id))) out.push(Number(id));
  }
  for (const id of item?.genre_ids || []) {
    if (Number.isFinite(Number(id))) out.push(Number(id));
  }
  return [...new Set(out)];
}

function decadeOf(item) {
  const year = Number(
    String(item?.year || item?.release_date || item?.first_air_date || "").slice(0, 4),
  );
  if (!Number.isFinite(year) || year < 1900) return null;
  return `${Math.floor(year / 10) * 10}s`;
}

function languageOf(item) {
  const lang = item?.original_language;
  return typeof lang === "string" && lang ? lang : null;
}

/**
 * Engagement of one watch event, 0..1.
 * Opening a title is a weak signal; watching into it or finishing it is strong.
 */
export function engagementOf(event, progress = {}) {
  if (event?.watched) return 1;
  const key = event?.key || `${event?.media_type}_${event?.id}`;
  const pct = clamp01((progress?.[key] || 0) / 100);
  return 0.35 + 0.65 * pct;
}

/** Exponential decay: 1 today, 0.5 after `halfLifeDays`. */
export function recencyWeight(at, { now = Date.now(), halfLifeDays = 45 } = {}) {
  const age = Math.max(0, now - (Number(at) || 0));
  return Math.pow(0.5, age / (halfLifeDays * DAY));
}

/**
 * Build the taste profile from watch events.
 *
 * @param {Array} events    watch events (or history rows)
 * @param {object} [opts]   { progress, now, halfLifeDays }
 * @returns {{genres: Map<number, number>, decades: Map<string, number>,
 *            languages: Map<string, number>, titleKeys: Set<string>, total: number}}
 */
export function buildTasteProfile(events = [], opts = {}) {
  const { progress = {}, now = Date.now(), halfLifeDays = 45 } = opts;
  const genres = new Map();
  const decades = new Map();
  const languages = new Map();
  const titleKeys = new Set();
  let total = 0;

  for (const event of Array.isArray(events) ? events : []) {
    if (!event || event.id == null) continue;
    const weight =
      engagementOf(event, progress) *
      recencyWeight(event.at ?? event.watchedAt, { now, halfLifeDays });
    if (weight <= 0) continue;
    total += weight;
    const key = titleKeyOf(event);
    if (key) titleKeys.add(key);

    const ids = genreIdsOf(event);
    for (const id of ids) genres.set(id, (genres.get(id) || 0) + weight / ids.length);

    const decade = decadeOf(event);
    if (decade) decades.set(decade, (decades.get(decade) || 0) + weight);

    const language = languageOf(event);
    if (language) languages.set(language, (languages.get(language) || 0) + weight);
  }

  return {
    genres,
    decades,
    languages,
    titleKeys,
    total,
    normalized: {
      genres: normalizeMap(genres),
      decades: normalizeMap(decades),
      languages: normalizeMap(languages),
    },
  };
}

function normalizeMap(map) {
  let max = 0;
  for (const value of map.values()) max = Math.max(max, value);
  if (max <= 0) return map;
  const out = new Map();
  for (const [key, value] of map) out.set(key, value / max);
  return out;
}

/**
 * Score one candidate against the profile.
 *
 * @returns {{score: number, affinity: number, quality: number, popularity: number}}
 */
export function scoreCandidate(candidate, profile, opts = {}) {
  const { seedWeight = 1, seedRank = 0 } = opts;
  const normGenres = profile?.normalized?.genres || normalizeMap(profile?.genres || new Map());
  const normDecades = profile?.normalized?.decades || normalizeMap(profile?.decades || new Map());
  const normLanguages =
    profile?.normalized?.languages || normalizeMap(profile?.languages || new Map());

  const ids = genreIdsOf(candidate);
  let affinity = 0;
  if (ids.length) {
    let sum = 0;
    for (const id of ids) sum += normGenres.get(id) || 0;
    affinity = sum / ids.length;
  }

  const decade = decadeOf(candidate);
  const decadeAffinity = decade ? normDecades.get(decade) || 0 : 0;

  const language = languageOf(candidate);
  const languageAffinity = language ? normLanguages.get(language) || 0 : 0;

  const quality = clamp01((Number(candidate?.vote_average) || 0) / 10);
  const popularity = clamp01(
    Math.log10(Math.max(1, Number(candidate?.popularity) || 1)) / 3,
  );

  const taste = 0.7 * affinity + 0.2 * decadeAffinity + 0.1 * languageAffinity;
  const score =
    0.45 * taste +
    0.2 * quality +
    0.15 * popularity +
    0.2 * clamp01(seedWeight) * (1 / (1 + seedRank * 0.25));

  return { score, affinity, quality, popularity };
}

/** Jaccard similarity of two candidates by genre ids (0..1). */
export function genreSimilarity(a, b) {
  const left = new Set(genreIdsOf(a));
  const right = new Set(genreIdsOf(b));
  if (!left.size || !right.size) return 0;
  let shared = 0;
  for (const id of left) if (right.has(id)) shared += 1;
  return shared / (left.size + right.size - shared);
}

/**
 * Maximal Marginal Relevance selection.
 *
 * @param {Array} scored  [{ item, score, reason }]
 * @param {object} [opts] { limit, lambda }  lambda 0 = pure relevance,
 *        1 = pure diversity
 */
export function diversify(scored, { limit = 20, lambda = 0.35 } = {}) {
  const pool = [...(scored || [])];
  const selected = [];
  while (pool.length && selected.length < limit) {
    let bestIndex = 0;
    let bestValue = -Infinity;
    for (let index = 0; index < pool.length; index += 1) {
      const candidate = pool[index];
      let similarity = 0;
      for (const chosen of selected) {
        similarity = Math.max(similarity, genreSimilarity(candidate.item, chosen.item));
      }
      const value = (1 - lambda) * candidate.score - lambda * similarity;
      if (value > bestValue) {
        bestValue = value;
        bestIndex = index;
      }
    }
    selected.push(pool.splice(bestIndex, 1)[0]);
  }
  return selected;
}

/**
 * Rank TMDB candidates into one explainable row.
 *
 * @param {object} input
 * @param {Array}  input.groups       [{ seed, items }] – one group per seed title
 * @param {object} input.profile      from `buildTasteProfile`
 * @param {Set}    [input.excludeKeys] title keys that must not appear
 * @param {number} [input.limit]
 * @param {number} [input.lambda]
 * @returns {Array<{item: object, score: number, reason: {key: string, title: string, media_type: string}|null}>}
 */
export function rankRecommendations({
  groups = [],
  profile,
  excludeKeys = new Set(),
  limit = 20,
  lambda = 0.35,
}) {
  const seen = new Set(excludeKeys);
  const scored = [];

  for (const group of groups) {
    const seed = group?.seed;
    const items = Array.isArray(group?.items) ? group.items : [];
    const seedWeight = clamp01(seed?.weight ?? 1);
    items.forEach((item, index) => {
      const key = titleKeyOf(item);
      if (!key || seen.has(key)) return;
      seen.add(key);
      const { score } = scoreCandidate(item, profile, {
        seedWeight,
        seedRank: index,
      });
      scored.push({
        item,
        score,
        reason: seed
          ? {
              key: titleKeyOf(seed),
              title: seed.title || seed.name || "",
              media_type: seed.media_type === "tv" ? "tv" : "movie",
            }
          : null,
      });
    });
  }

  scored.sort((a, b) => b.score - a.score);
  return diversify(scored, { limit, lambda });
}
