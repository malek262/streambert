// ── Title matching for the title-resolved source tier ────────────────────────
// Pure module (no network / DOM / Electron), unit-tested in
// test/arabic-match.test.mjs. Turns a TMDB title into provider queries and
// ranks provider results, refusing to guess when the match is ambiguous.

const {
  diceScore,
  looksLikeUrl,
  normalizeArabicTitle,
  parseTitleParts,
} = require("./arabicTitle.js");

/** Below this score a candidate is rejected outright. */
const MATCH_THRESHOLD = 0.5;

/** Two different titles this close to each other are treated as ambiguous. */
const AMBIGUOUS_DELTA = 0.07;

/**
 * Ordered query candidates for a title-only provider search.
 * Original title first (Arabic content is indexed under its Arabic name),
 * then the localised/English title, then year-suffixed variants.
 */
function buildQueryTitles({ title, originalTitle, year } = {}) {
  const base = [];
  const push = (value) => {
    const text = String(value ?? "").trim();
    if (text && !base.includes(text)) base.push(text);
  };
  push(originalTitle);
  push(title);

  const out = [...base];
  if (year) {
    for (const text of base) {
      const withYear = `${text} ${year}`;
      if (!out.includes(withYear)) out.push(withYear);
    }
  }
  return out;
}

/**
 * Score one provider result against one query title.
 * @param {string} query
 * @param {{title: string}} candidate
 * @param {{type?: "movie"|"tv", year?: number|string|null, season?: number|null, episode?: number|null}} opts
 */
function scoreCandidate(query, candidate, opts = {}) {
  const { type, year, season, episode } = opts;
  const q = normalizeArabicTitle(query);
  const parts = parseTitleParts(candidate?.title ?? "");
  if (!q || !parts.base) return { score: 0, parts };

  let score = diceScore(q, parts.base);
  if (parts.base.includes(q) || q.includes(parts.base)) score += 0.12;
  if (parts.base.startsWith(q) || q.startsWith(parts.base)) score += 0.06;

  if (year && parts.year) {
    score += Number(parts.year) === Number(year) ? 0.18 : -0.4;
  }

  if (type === "movie" && parts.isMovie === false) score -= 0.25;
  if (type === "tv" && parts.isMovie === true) score -= 0.25;

  if (type === "tv") {
    if (season != null && parts.season != null) {
      score += Number(parts.season) === Number(season) ? 0.15 : -0.3;
    }
    if (episode != null && parts.episode != null) {
      score += Number(parts.episode) === Number(episode) ? 0.15 : -0.3;
    }
  }

  return { score: Math.max(0, Math.min(1.5, score)), parts };
}

/**
 * Pick the best candidate, or report that the user has to choose.
 *
 * @param {Array<{title: string, url?: string}>} candidates
 * @param {string|string[]} queries
 * @param {object} opts  scoreCandidate options plus:
 *   threshold, delta, groupByBase (treat same-base results as one title, which
 *   is what series episode lists need)
 * @returns {{best: object|null, ambiguous: boolean, ranked: Array, matched: object|null, reason: string|null}}
 */
function pickBestCandidate(candidates, queries, opts = {}) {
  const {
    threshold = MATCH_THRESHOLD,
    delta = AMBIGUOUS_DELTA,
    groupByBase = false,
  } = opts;
  const queryList = (Array.isArray(queries) ? queries : [queries]).filter(
    Boolean,
  );

  const ranked = [];
  for (const candidate of candidates || []) {
    let best = null;
    for (const query of queryList) {
      const result = scoreCandidate(query, candidate, opts);
      if (!best || result.score > best.score) {
        best = { ...result, query };
      }
    }
    if (best) {
      ranked.push({
        candidate,
        score: best.score,
        parts: best.parts,
        query: best.query,
      });
    }
  }
  ranked.sort((a, b) => b.score - a.score);

  const top = ranked[0];
  if (!top || top.score < threshold) {
    return { best: null, ambiguous: false, ranked, matched: null, reason: "no-match" };
  }

  const rival = ranked.find(
    (entry) =>
      entry !== top &&
      (!groupByBase || entry.parts.base !== top.parts.base),
  );
  if (rival && rival.score >= threshold && top.score - rival.score < delta) {
    return { best: null, ambiguous: true, ranked, matched: null, reason: "ambiguous" };
  }

  return { best: top.candidate, ambiguous: false, ranked, matched: top, reason: null };
}

/** How usable a candidate title is (letters beat punctuation, longer beats shorter). */
function titleQuality(candidate) {
  const title = String(candidate?.title ?? "").trim();
  if (!title || looksLikeUrl(title)) return 0;
  return /[\p{L}]/u.test(title) ? 10 + title.length : title.length;
}

/**
 * Drop duplicate provider results (same URL or same id), keeping the entry with
 * the most usable title: the same card often appears several times in a page,
 * once with a decorative anchor ("-->") and once with the real title.
 */
function dedupeCandidates(candidates) {
  const index = new Map();
  for (const candidate of candidates || []) {
    const key = candidate?.url || candidate?.id || candidate?.title;
    if (!key) continue;
    const existing = index.get(key);
    if (!existing) {
      index.set(key, candidate);
      continue;
    }
    if (titleQuality(candidate) > titleQuality(existing)) {
      index.set(key, { ...existing, ...candidate });
    }
  }
  return [...index.values()];
}

module.exports = {
  buildQueryTitles,
  scoreCandidate,
  pickBestCandidate,
  dedupeCandidates,
  MATCH_THRESHOLD,
  AMBIGUOUS_DELTA,
};
