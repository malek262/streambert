// ── Continue Watching & Next Up ─────────────────────────────────────────────
// One place decides what the row shows, so the rules cannot drift between Home
// and the Library.
//
// A title appears when either
//   • it has a resume position: an unwatched entry with 2 % < progress < 98 %
//     (the *newest* such entry of the title, not only the newest entry), or
//   • it is a series with watched episodes, a known season structure, at least
//     one unwatched episode left, and the next episode after the furthest
//     watched one is not watched either ("Next Up").
//
// A series whose episodes are all watched, or that carries the title-level
// watched flag, is finished: it never shows up as Next Up again.
//
// Pure module (no React, no storage) so `node --test` can import it.

import { mediaKeyOf, progressKeyOf } from "./historyGroup.mjs";
import { nextEpisodeOf, normalizeSeasonCounts } from "./nextUp.mjs";

const EPISODE_KEY = /^tv_(\d+)_s(\d+)e(\d+)$/;

/**
 * Every finished episode of a show as `{season, episode}` pairs.
 *
 * An episode counts when it carries the watched flag *or* when playback
 * reached the end (progress ≥ 98 %) without the auto-mark having fired, so a
 * provider that reset before the threshold cannot make a finished episode look
 * unwatched.
 */
export function watchedEpisodesOf(mediaKey, watched = {}, progress = {}) {
  const out = [];
  const seen = new Set();
  const add = (key) => {
    const match = EPISODE_KEY.exec(key);
    if (!match || `tv_${match[1]}` !== mediaKey) return;
    const id = `${match[2]}:${match[3]}`;
    if (seen.has(id)) return;
    seen.add(id);
    out.push({ season: Number(match[2]), episode: Number(match[3]) });
  };
  for (const [key, flagged] of Object.entries(watched || {})) {
    if (flagged) add(key);
  }
  for (const [key, pct] of Object.entries(progress || {})) {
    if (Number(pct) >= 98) add(key);
  }
  return out;
}

const isEpisodeKeyWatched = (watched, progress, mediaKey, season, episode) => {
  const key = `${mediaKey}_s${season}e${episode}`;
  return !!watched?.[key] || Number(progress?.[key]) >= 98;
};

/** Total number of real episodes (specials excluded) of a show. */
function episodeTotal(seasonCounts) {
  return normalizeSeasonCounts(seasonCounts)
    .filter((season) => season.season_number > 0)
    .reduce((sum, season) => sum + season.episode_count, 0);
}

/**
 * @returns {"none"|"watching"|"completed"}
 */
export function watchStateOfTitle(
  mediaKey,
  watched = {},
  seasonCounts = null,
  progress = {},
) {
  if (!mediaKey) return "none";
  const isMovie = mediaKey.startsWith("movie_");
  if (isMovie) {
    return watched?.[mediaKey] || Number(progress?.[mediaKey]) >= 98
      ? "completed"
      : "none";
  }
  // A title-level flag means the user marked the whole show watched.
  if (watched?.[mediaKey]) return "completed";

  const episodes = watchedEpisodesOf(mediaKey, watched, progress);
  if (!episodes.length) return "none";

  const total = seasonCounts ? episodeTotal(seasonCounts) : 0;
  if (!total) return "watching";
  const watchedReal = episodes.filter((entry) => entry.season > 0).length;
  return watchedReal >= total ? "completed" : "watching";
}

/**
 * The next unwatched episode after the furthest watched one.
 * @returns {{season: number, episode: number}|null}
 */
export function nextUnwatchedEpisode(
  mediaKey,
  watched = {},
  seasonCounts = null,
  progress = {},
) {
  const counts = normalizeSeasonCounts(seasonCounts);
  if (!counts.length) return null;

  const episodes = watchedEpisodesOf(mediaKey, watched, progress).filter(
    (entry) => entry.season > 0,
  );
  if (!episodes.length) return null;

  const furthest = episodes.reduce((best, entry) =>
    entry.season > best.season ||
    (entry.season === best.season && entry.episode > best.episode)
      ? entry
      : best,
  );

  let candidate = nextEpisodeOf(furthest, counts);
  let guard = 0;
  while (
    candidate &&
    isEpisodeKeyWatched(
      watched,
      progress,
      mediaKey,
      candidate.season,
      candidate.episode,
    ) &&
    guard < 200
  ) {
    candidate = nextEpisodeOf(candidate, counts);
    guard += 1;
  }
  return candidate;
}

/**
 * Build the Continue Watching rows.
 *
 * @param {object} input
 * @param {Array}  input.history       watch history rows
 * @param {Object} input.progress      progress key → percentage
 * @param {Object} input.watched       watched flag map
 * @param {Object} input.dismissed     media key → timestamp
 * @param {Object} input.seasonCounts   `tv_<id>` → TMDB seasons
 * @returns {Array} rows with `_pk`, `_next` and `_kind`
 */
export function buildContinueRows({
  history = [],
  progress = {},
  watched = {},
  dismissed = {},
  seasonCounts = {},
} = {}) {
  const byTitle = new Map();
  for (const row of Array.isArray(history) ? history : []) {
    if (!row || row.id == null) continue;
    const mediaKey = mediaKeyOf(row);
    if (!mediaKey) continue;
    if (!byTitle.has(mediaKey)) byTitle.set(mediaKey, []);
    byTitle.get(mediaKey).push({ ...row, _pk: progressKeyOf(row) });
  }

  const out = [];
  for (const [mediaKey, rows] of byTitle) {
    if (dismissed?.[mediaKey] || watched[mediaKey]) continue;
    rows.sort((a, b) => (b.watchedAt || 0) - (a.watchedAt || 0));

    const isEpisode = (row) =>
      row.media_type === "tv" && row.season != null && row.episode != null;

    // 1. Resume: the newest entry that still has somewhere to go.
    const resumable = rows.find((row) => {
      if (watched[row._pk]) return false;
      if (row.media_type === "tv" && !isEpisode(row)) return false;
      const pct = progress[row._pk];
      return pct != null && pct > 2 && pct < 98;
    });
    if (resumable) {
      out.push({ ...resumable, _kind: "resume", _next: null });
      continue;
    }

    // 2. Next Up: only for a series that is not finished.
    if (!mediaKey.startsWith("tv_")) continue;
    if (
      watchStateOfTitle(mediaKey, watched, seasonCounts[mediaKey], progress) ===
      "completed"
    ) {
      continue;
    }
    const next = nextUnwatchedEpisode(
      mediaKey,
      watched,
      seasonCounts[mediaKey],
      progress,
    );
    if (!next) continue;

    const latest = rows[0];
    if (!latest) continue;
    out.push({
      ...latest,
      _pk: `tv_${latest.id}_s${next.season}e${next.episode}`,
      _kind: "next",
      _next: next,
    });
  }

  return out.sort((a, b) => (b.watchedAt || 0) - (a.watchedAt || 0));
}
