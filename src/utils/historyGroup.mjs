// ── Library / watch-history grouping ─────────────────────────────────────────
// Pure helpers: no React, no DOM, so `node --test` can import them directly.
//
// History is stored flat, one row per watched episode or movie. The library
// view groups it the way streaming apps do: one entry per title, with the
// episodes of a series folded into seasons.

export const DOCUMENTARY_GENRE_ID = 99;

// TMDB localises genre names, so the name check covers the languages the app
// is actually used in; the id check is authoritative.
const DOCUMENTARY_NAME =
  /documentary|وثائق|dokumentar|documentaire|documental|документальн|belgesel/i;

export function mediaTypeOf(entry) {
  return entry?.media_type === "tv" ? "tv" : "movie";
}

/** Progress / watched key of a history entry (matches App's key format). */
export function progressKeyOf(entry) {
  if (!entry || entry.id == null) return "";
  const type = mediaTypeOf(entry);
  if (type === "tv" && entry.season != null && entry.episode != null) {
    return `tv_${entry.id}_s${Number(entry.season)}e${Number(entry.episode)}`;
  }
  return `${type}_${entry.id}`;
}

/** Title-level key, shared by every episode of a series. */
export function mediaKeyOf(entry) {
  if (!entry || entry.id == null) return "";
  return `${mediaTypeOf(entry)}_${entry.id}`;
}

/** Show key behind a progress key (`tv_12_s1e2` → `tv_12`). */
export function mediaKeyFromProgressKey(progressKey) {
  const match = /^((?:tv|movie)_[^_]+)/.exec(String(progressKey || ""));
  return match ? match[1] : "";
}

export function genreIdsOf(entry) {
  const ids = [];
  for (const genre of entry?.genres || []) {
    const id = typeof genre === "number" ? genre : genre?.id;
    if (Number.isFinite(Number(id))) ids.push(Number(id));
  }
  for (const id of entry?.genre_ids || []) {
    if (Number.isFinite(Number(id))) ids.push(Number(id));
  }
  return ids;
}

export function isDocumentary(entry) {
  if (genreIdsOf(entry).includes(DOCUMENTARY_GENRE_ID)) return true;
  return (entry?.genres || []).some((genre) => {
    const name = typeof genre === "string" ? genre : genre?.name;
    return name ? DOCUMENTARY_NAME.test(name) : false;
  });
}

const watchedAtDesc = (a, b) => (b.watchedAt || 0) - (a.watchedAt || 0);

/** Episodes of a series folded into seasons, newest season first. */
export function seasonsOf(entries) {
  const map = new Map();
  for (const entry of entries) {
    const season = entry.season == null ? 0 : Number(entry.season);
    if (!map.has(season)) map.set(season, []);
    map.get(season).push(entry);
  }
  return [...map.entries()]
    .sort((a, b) => b[0] - a[0])
    .map(([season, episodes]) => ({
      season,
      episodes: episodes.sort(
        (a, b) => (Number(a.episode) || 0) - (Number(b.episode) || 0),
      ),
    }));
}

function emptyGroup(entry) {
  return {
    key: mediaKeyOf(entry),
    id: entry.id,
    media_type: mediaTypeOf(entry),
    title: entry.title || entry.name || "",
    poster_path: entry.poster_path || null,
    backdrop_path: entry.backdrop_path || null,
    year: entry.year || String(entry.release_date || entry.first_air_date || "").slice(0, 4) || null,
    vote_average: entry.vote_average ?? null,
    genres: Array.isArray(entry.genres) ? entry.genres : [],
    documentary: false,
    lastWatchedAt: 0,
    entries: [],
    seasons: [],
  };
}

/**
 * Fold flat history rows into title groups.
 *
 * @param {Array} history flat history rows, newest first
 * @returns {{all: Array, series: Array, movies: Array, documentaries: Array}}
 *   every bucket is sorted by the most recent watch
 */
export function groupHistory(history) {
  const map = new Map();
  for (const entry of history || []) {
    if (!entry || entry.id == null) continue;
    const key = mediaKeyOf(entry);
    let group = map.get(key);
    if (!group) {
      group = emptyGroup(entry);
      map.set(key, group);
    }
    group.entries.push(entry);
    if ((entry.watchedAt || 0) > group.lastWatchedAt) {
      group.lastWatchedAt = entry.watchedAt || 0;
    }
    // Older rows can be poorer than newer ones (or the other way round after a
    // partial write), so the group takes the best value it has seen.
    if (!group.poster_path && entry.poster_path) group.poster_path = entry.poster_path;
    if (!group.backdrop_path && entry.backdrop_path) group.backdrop_path = entry.backdrop_path;
    if (!group.title && (entry.title || entry.name)) group.title = entry.title || entry.name;
    if (!group.genres.length && Array.isArray(entry.genres) && entry.genres.length) {
      group.genres = entry.genres;
    }
    if (group.vote_average == null && entry.vote_average != null) {
      group.vote_average = entry.vote_average;
    }
    if (!group.year) {
      const year =
        entry.year || String(entry.release_date || entry.first_air_date || "").slice(0, 4);
      if (year) group.year = year;
    }
  }

  const groups = [...map.values()];
  for (const group of groups) {
    group.entries.sort(watchedAtDesc);
    group.documentary = group.entries.some(isDocumentary);
    group.episodeCount = group.entries.length;
    group.seasons = group.media_type === "tv" ? seasonsOf(group.entries) : [];
  }
  groups.sort((a, b) => b.lastWatchedAt - a.lastWatchedAt);

  return {
    all: groups,
    series: groups.filter((g) => g.media_type === "tv" && !g.documentary),
    movies: groups.filter((g) => g.media_type === "movie" && !g.documentary),
    documentaries: groups.filter((g) => g.documentary),
  };
}

/** Title / episode-name search over grouped history. */
export function filterGroups(groups, query) {
  const needle = String(query || "").trim().toLowerCase();
  if (!needle) return groups;
  return groups.filter(
    (group) =>
      group.title.toLowerCase().includes(needle) ||
      group.entries.some((entry) =>
        String(entry.episodeName || "").toLowerCase().includes(needle),
      ),
  );
}

/** Share of a season's episodes that carry a watched flag, 0..1. */
export function seasonProgress(season, watched) {
  const episodes = season?.episodes || [];
  if (!episodes.length) return 0;
  const seen = episodes.filter((entry) => watched?.[progressKeyOf(entry)]).length;
  return seen / episodes.length;
}
