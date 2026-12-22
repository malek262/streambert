// ── Title matching for the title-resolved source tier ────────────────────────
// Pure module (no network / DOM / Electron), unit-tested in
// test/arabic-match.test.mjs. Turns a TMDB title into provider queries and
// ranks provider results, refusing to guess when the match is ambiguous or
// when the result is a different kind of item / a different episode.

const {
  arabicOrdinalWord,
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
 * MyCima reads a colon in a query as syntax: "Dexter: Resurrection" returns
 * its home page while "Dexter Resurrection" returns matching titles. Keep the
 * input and add a search-only variant; punctuation remains available to match
 * scoring, and other punctuation (e.g. "S.W.A.T.") remains intact.
 */
const QUERY_SYNTAX = /[:：]+/g;

/** A query with the same words and none of the syntax punctuation. */
function searchSafeQuery(text) {
  return String(text ?? "")
    .replace(QUERY_SYNTAX, " ")
    .replace(/\s+/g, " ")
    .trim();
}

/**
 * Ordered query candidates for a title-only provider search.
 * Original title first (Arabic content is indexed under its Arabic name),
 * then the localised/English title, then year-suffixed variants, then the
 * season/episode-qualified form for a series.
 *
 * The qualified query is an *addition*, never a replacement: providers treat
 * the extra tokens as OR terms and re-rank, so it finds the exact episode post
 * when the site titles it that way and hurts when it does not. Every query's
 * results are merged and scored once.
 *
 * @param {{title?: string, originalTitle?: string, year?: number|string|null,
 *          season?: number|null, episode?: number|null, qualified?: boolean}} [input]
 */
function buildQueryTitles({
  title,
  originalTitle,
  altTitles,
  year,
  season,
  episode,
  qualified = true,
} = {}) {
  const primary = [];
  const push = (list, value) => {
    const text = String(value ?? "").trim();
    if (text && !list.includes(text)) list.push(text);
  };
  push(primary, originalTitle);
  push(primary, title);

  // Alternative titles (TMDB's Arabic names for the same work) are searched
  // bare: a provider indexes a show under the name its audience uses, and the
  // year/season-qualified forms would only multiply requests.
  const alt = [];
  for (const value of Array.isArray(altTitles) ? altTitles : []) {
    push(alt, value);
  }
  const out = [...primary, ...alt.filter((text) => !primary.includes(text))];

  if (year) {
    for (const text of primary) {
      const withYear = `${text} ${year}`;
      if (!out.includes(withYear)) out.push(withYear);
    }
  }
  if (qualified && season != null && episode != null) {
    const ordinal = arabicOrdinalWord(season);
    for (const text of primary) {
      const withSeason = `${text} الموسم ${ordinal} الحلقة ${episode}`;
      if (!out.includes(withSeason)) out.push(withSeason);
    }
  }
  for (const text of [...out]) {
    const safe = searchSafeQuery(text);
    if (safe && safe !== text && !out.includes(safe)) out.push(safe);
  }
  return out;
}

/**
 * Only the bare titles. Providers whose search is AND-style (Wecima) return
 * nothing for a year- or season-qualified query, so they must never receive one.
 */
function buildBareQueryTitles({ title, originalTitle, altTitles } = {}) {
  return buildQueryTitles({ title, originalTitle, altTitles, qualified: false });
}


/**
 * Word-level Sørensen–Dice on the normalised titles.
 * Bigram similarity alone is unreliable on short Arabic titles: "جزيرة الضباب"
 * scores 0.50 against "باب الحارة" purely because common bigrams ("ال", "اب",
 * "با", "ره") line up, while the two titles share no word at all.
 */
function tokenDice(a, b) {
  const left = new Set(String(a ?? "").split(" ").filter(Boolean));
  const right = new Set(String(b ?? "").split(" ").filter(Boolean));
  if (!left.size || !right.size) return 0;
  let overlap = 0;
  for (const token of left) if (right.has(token)) overlap += 1;
  return (2 * overlap) / (left.size + right.size);
}

/**
 * Score one provider result against one query title.
 *
 * Hard rejects (score 0, never selectable):
 *  - the result is a different kind of item (a movie for a series page, or an
 *    episode page for a movie page)
 *  - the result carries a season/episode number that contradicts the request
 *
 * @param {string} query
 * @param {{title: string, url?: string}} candidate
 * @param {{type?: "movie"|"tv", year?: number|string|null, season?: number|null, episode?: number|null}} opts
 */
function scoreCandidate(query, candidate, opts = {}) {
  const { type, year, season, episode } = opts;
  const q = normalizeArabicTitle(query);
  const parts = parseTitleParts(candidate?.title ?? "", candidate?.url ?? null);
  if (!q || !parts.base) return { score: 0, parts, rejected: "empty" };

  if (type === "movie" && (parts.isMovie === false || parts.episode != null)) {
    return { score: 0, parts, rejected: "type" };
  }
  if (type === "tv" && parts.isMovie === true) {
    return { score: 0, parts, rejected: "type" };
  }
  if (type === "tv") {
    if (
      season != null &&
      parts.season != null &&
      Number(parts.season) !== Number(season)
    ) {
      return { score: 0, parts, rejected: "season" };
    }
    if (
      episode != null &&
      parts.episode != null &&
      Number(parts.episode) !== Number(episode)
    ) {
      return { score: 0, parts, rejected: "episode" };
    }
  }

  const token = tokenDice(q, parts.base);
  const bigram = diceScore(q, parts.base);
  let score = 0.6 * token + 0.4 * bigram;

  // `covers`: the result's own title contains the whole query ("مخلوق جيونغسونغ
  // Gyeongseong Creature" for "Gyeongseong Creature"). `fragment`: the result
  // is only part of the query ("Creature" for "Gyeongseong Creature"), which is
  // how a different, shorter show shows up in the results.
  const covers = parts.base.includes(q);
  const fragment = !covers && q.includes(parts.base);
  if (token > 0) {
    if (covers || fragment) score += 0.12;
    if (parts.base.startsWith(q) || q.startsWith(parts.base)) score += 0.06;
  }

  // Some providers return the release year as its own field (Wecima's live
  // search); the title only carries it when the site writes it there.
  const candidateYear =
    candidate?.year != null && Number.isFinite(Number(candidate.year))
      ? Number(candidate.year)
      : parts.year;
  if (year && candidateYear) {
    score += Number(candidateYear) === Number(year) ? 0.18 : -0.4;
  }
  if (type === "tv") {
    if (season != null && parts.season != null && Number(parts.season) === Number(season)) {
      score += 0.1;
    }
    if (episode != null && parts.episode != null && Number(parts.episode) === Number(episode)) {
      score += 0.1;
    }
  }

  return { score: Math.max(0, Math.min(1.5, score)), parts, covers, fragment };
}

/**
 * Pick the best candidate, or report that the user has to choose.
 *
 * @param {Array<{title: string, url?: string}>} candidates
 * @param {string|string[]} queries
 * @param {object} opts  scoreCandidate options plus:
 *   threshold, delta, groupByBase (treat same-base results as one title, which
 *   is what series episode lists need) and primaryCount (how many leading
 *   queries are the title the viewer asked for: when one of those matches
 *   cleanly it decides, so an alternative title can never outrank or muddy it)
 * @returns {{best: object|null, ambiguous: boolean, ranked: Array, matched: object|null, reason: string|null}}
 */
function rankCandidates(candidates, queryList, opts = {}) {
  const ranked = [];
  for (const candidate of candidates || []) {
    let best = null;
    for (const query of queryList) {
      const result = scoreCandidate(query, candidate, opts);
      // hard rejects are never selectable and never shown to the user
      if (result.rejected) continue;
      if (!best || result.score > best.score) {
        best = { ...result, query };
      }
    }
    if (best && best.score > 0) {
      ranked.push({
        candidate,
        score: best.score,
        parts: best.parts,
        query: best.query,
        covers: best.covers === true,
        fragment: best.fragment === true,
      });
    }
  }
  ranked.sort((a, b) => b.score - a.score);
  return ranked;
}

function decide(ranked, { threshold, delta, groupByBase }) {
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
    // A title that covers the whole query beats one that is only a part of it:
    // "Creature" inside "Gyeongseong Creature" is another show, not a rival.
    if (top.covers !== rival.covers) {
      const winner = top.covers ? top : rival;
      return { best: winner.candidate, ambiguous: false, ranked, matched: winner, reason: null };
    }
    return { best: null, ambiguous: true, ranked, matched: null, reason: "ambiguous" };
  }

  return { best: top.candidate, ambiguous: false, ranked, matched: top, reason: null };
}

function pickBestCandidate(candidates, queries, opts = {}) {
  const {
    threshold = MATCH_THRESHOLD,
    delta = AMBIGUOUS_DELTA,
    groupByBase = false,
    primaryCount = 0,
  } = opts;
  const queryList = (Array.isArray(queries) ? queries : [queries]).filter(
    Boolean,
  );
  const rules = { threshold, delta, groupByBase };

  const decision = decide(rankCandidates(candidates, queryList, opts), rules);
  if (primaryCount <= 0 || primaryCount >= queryList.length) return decision;

  // The title the viewer asked for wins whenever it is there: an alternative
  // title may only answer when it is not.
  const primary = decide(
    rankCandidates(candidates, queryList.slice(0, primaryCount), opts),
    rules,
  );
  return primary.best ? primary : decision;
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
  buildBareQueryTitles,
  searchSafeQuery,
  scoreCandidate,
  tokenDice,
  pickBestCandidate,
  dedupeCandidates,
  MATCH_THRESHOLD,
  AMBIGUOUS_DELTA,
};
