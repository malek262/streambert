// ── Next Up ─────────────────────────────────────────────────────────────────
// Finishing an episode must not delete a series from Continue Watching: it
// advances to the next episode instead, the way Netflix, Jellyfin, Plex and
// Stremio all do.
//
// `seasonCounts` is the TMDB `/tv/{id}` `seasons` array reduced to
// `[{ season_number, episode_count }]`. Specials (season 0) are never used as
// an advance target unless the user is already inside them.
//
// Pure module (no React, no network) so `node --test` can import it.

/** Normalise a TMDB `seasons` array (or anything shaped like it). */
export function normalizeSeasonCounts(seasons) {
  if (!Array.isArray(seasons)) return [];
  return seasons
    .map((season) => ({
      season_number: Number(season?.season_number),
      episode_count: Number(season?.episode_count),
    }))
    .filter(
      (season) =>
        Number.isFinite(season.season_number) &&
        Number.isFinite(season.episode_count) &&
        season.episode_count > 0,
    )
    .sort((a, b) => a.season_number - b.season_number);
}

/**
 * Next episode after `{ season, episode }`.
 *
 * @param {{season: number|null, episode: number|null}} current
 * @param {Array} seasonCounts  from `normalizeSeasonCounts`
 * @returns {{season: number, episode: number}|null} null when the series is
 *   finished or the data is missing.
 */
export function nextEpisodeOf(current, seasonCounts) {
  const seasons = normalizeSeasonCounts(seasonCounts);
  if (!seasons.length) return null;
  const season = Number(current?.season);
  const episode = Number(current?.episode);
  if (!Number.isFinite(season) || !Number.isFinite(episode)) return null;

  const currentSeason = seasons.find((entry) => entry.season_number === season);
  if (currentSeason && episode < currentSeason.episode_count) {
    return { season, episode: episode + 1 };
  }

  // Advance to the next real season. Season 0 (specials) is skipped unless the
  // user is currently inside it.
  const candidates = seasons.filter((entry) =>
    season === 0
      ? entry.season_number > 0
      : entry.season_number > season && entry.season_number !== 0,
  );
  if (!candidates.length) return null;
  return { season: candidates[0].season_number, episode: 1 };
}

/**
 * Next-up entry for a history row.
 *
 * @param {object} row  history row (`media_type`, `id`, `season`, `episode`)
 * @param {Object<string, Array>} countsByShow  title key → season counts
 * @returns {{season: number, episode: number}|null}
 */
export function nextUpForRow(row, countsByShow) {
  if (!row || row.media_type !== "tv") return null;
  const key = `tv_${row.id}`;
  const counts = countsByShow?.[key];
  if (!counts) return null;
  return nextEpisodeOf({ season: row.season, episode: row.episode }, counts);
}

/**
 * Label for a Continue Watching card: what the card will actually open.
 * @returns {{kind: "resume"|"next", season: number|null, episode: number|null}}
 */
export function continueTarget(row, countsByShow) {
  if (!row || row.media_type !== "tv") {
    return { kind: "resume", season: null, episode: null };
  }
  const next = nextUpForRow(row, countsByShow);
  if (next) return { kind: "next", season: next.season, episode: next.episode };
  return { kind: "resume", season: row.season ?? null, episode: row.episode ?? null };
}
