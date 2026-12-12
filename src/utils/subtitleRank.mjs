// ── Subtitle result ranking ───────────────────────────────────────────────────
// Pure module: no DOM, no network. The main process returns the raw rows of
// every subtitle provider; this module drops what cannot be rendered or is
// machine-made, and orders the rest so the first row is the one most likely to
// be a human translation that is in sync with what is playing.
//
// Signals, in the order they matter:
//   1. a movie-hash match (the only proof of sync) — providers report it as a
//      match score, so a provider score is used as-is when present
//   2. the release it was made for compared with the file that is playing
//      (src/utils/subtitleRelease.mjs) — a subtitle timed for another release
//      is off by however much those two releases differ
//   3. human-made: no AI / machine flag
//   4. download count, the best proxy for "in sync", because a badly timed
//      subtitle is downloaded once and never again
//   5. content quality flags a provider computed from the file itself
//   6. hearing-impaired rows last, unless the viewer asked for them

import { matchRelease } from "./subtitleRelease.mjs";

const IMAGE_FORMATS = new Set(["sub", "idx", "sup", "vobsub", "img", "pgs"]);

const TIMING_FLAGS = new Set(["bad_timing", "overlapping_cues"]);
const CONTENT_FLAGS = new Set([
  "too_few_cues",
  "leftover_ads",
  "wrong_language",
  "encoding_problems",
]);

const RTL_LANGUAGES = new Set(["ar", "he", "fa", "ur", "ps", "sd", "yi"]);

export function isRtlLanguage(code) {
  return RTL_LANGUAGES.has(String(code || "").toLowerCase().split(/[-_]/)[0]);
}

function formatOf(result) {
  const explicit = String(result?.format || "").toLowerCase();
  if (explicit) return explicit;
  const name = String(result?.file_name || result?.release || "");
  const match = name.match(/\.([a-z0-9]{2,5})$/i);
  return match ? match[1].toLowerCase() : "";
}

export function isImageSubtitle(result) {
  return IMAGE_FORMATS.has(formatOf(result));
}

export function isMachineSubtitle(result) {
  return !!(result?.ai_translated || result?.machine_translated);
}

function qualityFlags(result) {
  const flags = result?.quality_flags;
  return Array.isArray(flags) ? flags.map((flag) => String(flag)) : [];
}

/**
 * Score one row. Higher is better; `null` means the row must not be offered.
 * @param {object} result normalized provider row
 * @param {{excludeMachine?: boolean, wantHearingImpaired?: boolean, playingRelease?: string}} [options]
 */
export function scoreSubtitle(result, options = {}) {
  const { excludeMachine = true, wantHearingImpaired = false } = options;
  if (!result || typeof result !== "object") return null;
  if (isImageSubtitle(result)) return null; // bitmaps cannot be rendered here
  if (excludeMachine && isMachineSubtitle(result)) return null;

  let score = 0;
  if (!isMachineSubtitle(result)) score += 50;

  const match = Number(result.match_score);
  if (Number.isFinite(match) && match > 0) score += Math.min(100, match) * 0.3;

  score += matchRelease(result, options.playingRelease).score;

  const downloads = Number(result.download_count) || 0;
  if (downloads > 0) score += Math.min(30, Math.log10(downloads + 1) * 8);

  // Symmetric on purpose: an HI row is not just unpenalised when the viewer
  // asked for it, it is preferred over a plain row of the same quality.
  if (result.hearing_impaired) score += wantHearingImpaired ? 20 : -20;

  for (const flag of qualityFlags(result)) {
    if (TIMING_FLAGS.has(flag)) score -= 25;
    else if (CONTENT_FLAGS.has(flag)) score -= 10;
  }

  const format = formatOf(result);
  if (format === "ass" || format === "ssa") score -= 2;

  return score;
}

/**
 * Drop what cannot be shown and order the rest best first.
 * @param {Array<object>} results
 * @param {{excludeMachine?: boolean, wantHearingImpaired?: boolean, playingRelease?: string}} [options]
 * @returns {Array<object>} the kept rows, each with a numeric `score` and a
 *   `release_match` verdict ("exact" | "close" | "conflict" | "unknown")
 */
export function rankSubtitles(results, options = {}) {
  const list = Array.isArray(results) ? results : [];
  const scored = [];
  list.forEach((result, index) => {
    const score = scoreSubtitle(result, options);
    if (score === null) return;
    scored.push({
      ...result,
      score,
      release_match: matchRelease(result, options.playingRelease).verdict,
      _index: index,
    });
  });
  scored.sort((a, b) => b.score - a.score || a._index - b._index);
  return scored.map(({ _index, ...row }) => row);
}

/** Badges a row deserves, for the result list. */
export function subtitleBadges(result) {
  const badges = [];
  if (result?.ai_translated) badges.push("ai");
  if (result?.machine_translated) badges.push("machine");
  if (result?.hearing_impaired) badges.push("hi");
  const flags = qualityFlags(result);
  if (flags.some((flag) => TIMING_FLAGS.has(flag))) badges.push("timing");
  if (flags.some((flag) => CONTENT_FLAGS.has(flag))) badges.push("quality");
  return badges;
}
