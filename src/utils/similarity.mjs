// ── "More like this" similarity ─────────────────────────────────────────────
// TMDB's `/recommendations` is the strongest single signal, but it is thin for
// niche titles and it never says *why* two titles match. This module builds a
// signature from the source title (keywords, key people, genres) and scores the
// candidates of several sources so that a shared director or a shared keyword
// can outrank a long tail of loosely related recommendations.
//
// Pure module (no React, no storage, no network) so `node --test` can import it.

import { isUnreleasedItem } from "./dates.mjs";

export const KEYWORD_LIMIT = 8;
export const DIRECTOR_LIMIT = 2;
export const CAST_LIMIT = 2;

// Crew jobs that carry a title's identity. A shared director or creator is a
// much stronger signal than a shared actor, so they are kept apart.
const IDENTITY_JOBS = new Set(["Director", "Creator", "Co-Director"]);

/** Keyword ids of a TMDB keyword payload (`{ results: [...] }` or an array). */
export function pickKeywordIds(payload, limit = KEYWORD_LIMIT) {
  const list = Array.isArray(payload) ? payload : payload?.results;
  if (!Array.isArray(list)) return [];
  const out = [];
  for (const entry of list) {
    const id = Number(entry?.id);
    if (Number.isFinite(id) && !out.includes(id)) out.push(id);
    if (out.length >= limit) break;
  }
  return out;
}

/**
 * Ids of the people that define a title: directors / creators first, then the
 * top-billed cast.
 * @returns {{identity: number[], cast: number[]}}
 */
export function pickPeopleIds(credits, { directorLimit = DIRECTOR_LIMIT, castLimit = CAST_LIMIT } = {}) {
  const identity = [];
  const cast = [];
  const crew = Array.isArray(credits?.crew) ? credits.crew : [];
  const castList = Array.isArray(credits?.cast) ? credits.cast : [];

  for (const member of crew) {
    if (!IDENTITY_JOBS.has(member?.job)) continue;
    const id = Number(member?.id);
    if (Number.isFinite(id) && !identity.includes(id)) identity.push(id);
    if (identity.length >= directorLimit) break;
  }
  for (const member of castList) {
    const id = Number(member?.id);
    if (Number.isFinite(id) && !cast.includes(id)) cast.push(id);
    if (cast.length >= castLimit) break;
  }
  return { identity, cast };
}

/** Genre ids from either a detail payload (`genres: [{id}]`) or a list item. */
export function pickGenreIds(item) {
  if (Array.isArray(item?.genre_ids)) {
    return item.genre_ids.map(Number).filter(Number.isFinite);
  }
  if (Array.isArray(item?.genres)) {
    return item.genres.map((genre) => Number(genre?.id)).filter(Number.isFinite);
  }
  return [];
}

/**
 * Everything the similarity queries need, derived from the source title.
 * @param {object} input
 * @param {object} input.keywords  TMDB keyword payload
 * @param {object} input.credits   TMDB credits payload
 * @param {object} input.item      the source title (genres, language, year)
 */
export function buildSignature({ keywords = null, credits = null, item = null } = {}) {
  const { identity, cast } = pickPeopleIds(credits);
  return {
    keywordIds: pickKeywordIds(keywords),
    peopleIds: [...identity, ...cast],
    identityIds: identity,
    genreIds: pickGenreIds(item),
    language: String(item?.original_language || "").toLowerCase(),
  };
}

/**
 * Discover queries that widen the candidate pool.
 * Keyword and people queries stay separate: mixing them in one OR query would
 * return titles that match neither signal well.
 * @returns {Array<{source: string, filters: object}>}
 */
export function discoverQueries(signature) {
  const queries = [];
  const base = { sortBy: "popularity.desc", releasedOnly: true };

  if (signature?.keywordIds?.length) {
    queries.push({
      source: "keyword",
      filters: {
        ...base,
        withKeywords: signature.keywordIds.join("|"),
        withGenres: (signature.genreIds || []).join("|"),
        voteCountGte: 30,
      },
    });
  }
  if (signature?.identityIds?.length) {
    queries.push({
      source: "people",
      filters: { ...base, withPeople: signature.identityIds.join("|") },
    });
  }
  // A title without keywords or crew data still deserves a genre-based tail.
  if (!queries.length && signature?.genreIds?.length) {
    queries.push({
      source: "genre",
      filters: { ...base, withGenres: signature.genreIds.join("|"), voteCountGte: 100 },
    });
  }
  return queries;
}

const SOURCE_BASE = {
  recommendation: 2.0,
  similar: 1.35,
  people: 1.3,
  keyword: 1.1,
  genre: 0.8,
};

const clamp01 = (value) => Math.min(1, Math.max(0, value));

/**
 * Score one candidate.
 * @param {object} item
 * @param {object} context { source, index, size, genreIds, language }
 */
export function scoreCandidate(item, { source = "recommendation", index = 0, size = 1, genreIds = [], language = "" } = {}) {
  const base = SOURCE_BASE[source] ?? 1;
  // Rank inside its own source: the first hits of a query are its best ones.
  const rankPenalty = size > 1 ? 0.5 * (index / (size - 1)) : 0;

  const voteAverage = Number(item?.vote_average);
  const voteCount = Number(item?.vote_count);
  const quality =
    0.3 * clamp01((voteAverage - 5.5) / 4) +
    0.2 * clamp01(Math.log10(Math.max(voteCount, 0) + 1) / 5);

  const candidateGenres = Array.isArray(item?.genre_ids) ? item.genre_ids : [];
  const overlap = genreIds.length
    ? candidateGenres.filter((id) => genreIds.includes(id)).length / genreIds.length
    : 0;
  const sameLanguage =
    language && String(item?.original_language || "").toLowerCase() === language ? 0.1 : 0;

  return base - rankPenalty + quality + 0.15 * overlap + sameLanguage;
}

/**
 * Merge candidate groups into one ranked list.
 * A title that several sources agree on keeps its best score, which is what
 * pushes the strongest matches to the front.
 *
 * @param {Array<{source: string, items: Array}>} groups
 * @param {object} options { ownId, genreIds, language }
 * @returns {Array} ranked items, each with `_similarScore` / `_similarSource`
 */
export function mergeSimilar(groups = [], { ownId = null, genreIds = [], language = "" } = {}) {
  const best = new Map();

  for (const group of groups) {
    const list = Array.isArray(group?.items) ? group.items : [];
    list.forEach((item, index) => {
      const id = Number(item?.id);
      if (!Number.isFinite(id) || id === Number(ownId)) return;
      if (isUnreleasedItem(item)) return;
      const score = scoreCandidate(item, {
        source: group.source,
        index,
        size: list.length,
        genreIds,
        language,
      });
      const key = String(id);
      const previous = best.get(key);
      if (!previous || score > previous.score) {
        best.set(key, { item, score, source: group.source });
      }
    });
  }

  return [...best.values()]
    .sort((a, b) => b.score - a.score)
    .map(({ item, score, source }) => ({
      ...item,
      _similarScore: score,
      _similarSource: source,
    }));
}
