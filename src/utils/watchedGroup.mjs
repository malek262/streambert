// ── Watched list ─────────────────────────────────────────────────────────────
// "Watched" is a flag map (`movie_123`, `tv_45_s1e2`), so the library rebuilds
// titles from three sources: the records written when something was marked
// watched, the history rows whose key is flagged, and — for marks made before
// records existed — the key itself, resolved against TMDB.
// Pure module (no React, no network) so it can be unit-tested.

import { progressKeyOf } from "./historyGroup.mjs";

const KEY_PATTERN = /^(movie|tv)_(\d+)(?:_s(\d+)e(\d+))?$/;

/** `{ media_type, id, season, episode }` from a watched key, or null. */
export function parseWatchedKey(key) {
  const match = KEY_PATTERN.exec(String(key || ""));
  if (!match) return null;
  return {
    media_type: match[1],
    id: Number(match[2]),
    season: match[3] ? Number(match[3]) : null,
    episode: match[4] ? Number(match[4]) : null,
  };
}

function emptyGroup(parsed) {
  return {
    key: `${parsed.media_type}_${parsed.id}`,
    id: parsed.id,
    media_type: parsed.media_type,
    title: "",
    poster_path: null,
    backdrop_path: null,
    year: null,
    vote_average: null,
    watchedAt: 0,
    episodeCount: 0,
    lastSeason: null,
    lastEpisode: null,
    lastEpisodeName: null,
    keys: [],
    needsMeta: true,
  };
}

/**
 * Fold the watched flags into one entry per title.
 * @param {Object} watched   flag map
 * @param {Object} records   metadata written by `markWatched`
 * @param {Array}  history   watch history rows
 * @returns {Array} groups, most recently watched first
 */
export function groupWatched(watched = {}, records = {}, history = []) {
  const byKey = new Map();
  for (const row of history) {
    const key = progressKeyOf(row);
    if (key) byKey.set(key, row);
  }

  const groups = new Map();
  for (const key of Object.keys(watched)) {
    if (!watched[key]) continue;
    const parsed = parseWatchedKey(key);
    if (!parsed) continue;

    // Only a record that actually carries a title counts as metadata; a bare
    // key must still be resolved against TMDB by the caller.
    const record = records[key]?.title ? records[key] : null;
    const row = byKey.get(key) || null;
    const source = record || row;
    const mediaKey = `${parsed.media_type}_${parsed.id}`;

    let group = groups.get(mediaKey);
    if (!group) {
      group = emptyGroup(parsed);
      groups.set(mediaKey, group);
    }
    group.keys.push(key);
    if (parsed.episode != null) group.episodeCount += 1;

    if (source) {
      if (source.genres?.length && !group.genres?.length) group.genres = source.genres;
      group.needsMeta = false;
      if (!group.title && (source.title || source.name)) {
        group.title = source.title || source.name;
      }
      if (!group.poster_path && source.poster_path) group.poster_path = source.poster_path;
      if (!group.backdrop_path && source.backdrop_path) {
        group.backdrop_path = source.backdrop_path;
      }
      if (!group.year) {
        group.year =
          source.year ||
          String(source.release_date || source.first_air_date || "").slice(0, 4) ||
          null;
      }
      if (group.vote_average == null && source.vote_average != null) {
        group.vote_average = source.vote_average;
      }
      const at = Number(record?.watchedAt || row?.watchedAt || 0);
      if (at > group.watchedAt) {
        group.watchedAt = at;
        group.lastSeason = parsed.season;
        group.lastEpisode = parsed.episode;
        group.lastEpisodeName = source.episodeName || null;
      }
    }
  }

  return [...groups.values()].sort((a, b) => b.watchedAt - a.watchedAt);
}
