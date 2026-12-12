// ── Title matching for hydrated list entries ────────────────────────────────
// Pure module (no React / network) so it can be unit-tested.
//
// MDBList reports the English (or original) title, while TMDB answers in the
// user's metadata language. Comparing the two naively drops legitimate items
// and triggers a slow search fallback for every one of them, so titles are
// only compared when both sides use the same script; otherwise the TMDB id
// plus the release year decide.

const LATIN_ONLY = /^[\p{Script=Latin}\p{N}\p{P}\p{Z}]*$/u;

export function normalizeTitle(value) {
  return String(value ?? "")
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim();
}

function isLatin(value) {
  const text = String(value ?? "");
  return LATIN_ONLY.test(text) && /\p{L}/u.test(text);
}

/** True when both titles can be compared at all (same script). */
export function titlesComparable(a, b) {
  const left = String(a ?? "").trim();
  const right = String(b ?? "").trim();
  if (!left || !right) return false;
  return isLatin(left) === isLatin(right);
}

/** "the institute" contains "institute" as whole words, but not "institutes". */
function containsWords(haystack, needle) {
  const index = haystack.indexOf(needle);
  if (index === -1) return false;
  const before = index === 0 || haystack[index - 1] === " ";
  const end = index + needle.length;
  const after = end === haystack.length || haystack[end] === " ";
  return before && after;
}

export function titlesMatch(a, b) {
  const left = normalizeTitle(a);
  const right = normalizeTitle(b);
  if (!left || !right) return false;
  if (left === right) return true;
  if (containsWords(left, right) || containsWords(right, left)) return true;

  const leftTokens = new Set(left.split(" ").filter(Boolean));
  const rightTokens = new Set(right.split(" ").filter(Boolean));
  const overlap = [...leftTokens].filter((token) => rightTokens.has(token)).length;
  if (!overlap) return false;

  // Sørensen–Dice on words, with a high bar: one shared word such as "the"
  // must never make two different titles match.
  const dice = (2 * overlap) / (leftTokens.size + rightTokens.size);
  if (dice >= 0.8) return true;

  const [shorter, longer] =
    leftTokens.size <= rightTokens.size
      ? [leftTokens, rightTokens]
      : [rightTokens, leftTokens];
  return [...shorter].every((token) => longer.has(token));
}

const yearOf = (value) => {
  const year = Number(String(value ?? "").slice(0, 4));
  return Number.isInteger(year) && year > 1800 ? year : null;
};

/**
 * Does this TMDB item belong to the MDBList entry?
 * Rejects on a year mismatch, and on a title mismatch when the titles are
 * comparable. An entry without a usable title is accepted on the id alone.
 */
export function entryMatches(entry, details) {
  const expectedYear = Number(entry?.release_year);
  const actualYear = yearOf(details?.release_date || details?.first_air_date);
  if (
    Number.isInteger(expectedYear) &&
    expectedYear > 1800 &&
    actualYear &&
    Math.abs(expectedYear - actualYear) > 1
  ) {
    return false;
  }

  const expected = entry?.title;
  if (!expected) return true;
  const candidates = [
    details?.title,
    details?.name,
    details?.original_title,
    details?.original_name,
  ].filter((candidate) => titlesComparable(expected, candidate));
  if (!candidates.length) return true;
  return candidates.some((candidate) => titlesMatch(expected, candidate));
}

/**
 * Best TMDB search result for an entry.
 *
 * A comparable title that matches is required, unless no candidate can be
 * compared at all (the two sides use different scripts): then, and only then,
 * the top hit with a matching year is accepted. A year match on its own never
 * resolves an entry, because that is how a search turns into the wrong title.
 */
export function pickSearchResult(results, title, year) {
  const expectedYear = Number(year);
  const expected = String(title ?? "").trim();
  const scored = (Array.isArray(results) ? results : []).map((item, index) => {
    const itemYear = yearOf(item?.release_date || item?.first_air_date);
    const yearOk =
      !Number.isInteger(expectedYear) ||
      expectedYear <= 0 ||
      !itemYear ||
      Math.abs(expectedYear - itemYear) <= 1;
    const candidates = [
      item?.title,
      item?.name,
      item?.original_title,
      item?.original_name,
    ].filter(Boolean);
    const comparable = candidates.some((candidate) =>
      titlesComparable(expected, candidate),
    );
    const titleOk = candidates.some(
      (candidate) =>
        titlesComparable(expected, candidate) && titlesMatch(expected, candidate),
    );
    return {
      item,
      index,
      comparable,
      titleOk,
      yearOk,
      score: (titleOk ? 2 : 0) + (yearOk ? 1 : 0),
    };
  });
  scored.sort((a, b) => b.score - a.score || a.index - b.index);
  const best = scored[0];
  if (!best || !expected) return null;
  if (best.titleOk) return best.item;
  const anyComparable = scored.some((entry) => entry.comparable);
  if (!anyComparable && best.yearOk && best.index === 0) return best.item;
  return null;
}
