export function seasonSummary(seasons, fallback) {
  return {
    regular: seasons.length
      ? seasons.filter((season) => season.season_number > 0).length
      : fallback || 0,
    specials: seasons.find((season) => season.season_number === 0)?.episode_count || 0,
  };
}

/** Use the displayed episode order, including virtual seasons and specials. */
export function heroEpisode({
  episodes,
  seriesKey,
  season,
  preferred,
  watched,
  progress,
  restricted,
  isUnreleased,
}) {
  if (restricted || watched?.[seriesKey]) return null;
  let first = null;
  let resume = null;
  for (const episode of episodes) {
    const number = episode.episode_number;
    const key = `${seriesKey}_s${season}e${number}`;
    const percent = progress?.[key] || 0;
    if (watched?.[key] || percent >= 98 || isUnreleased(episode.air_date)) continue;
    first ??= episode;
    if (percent > 2) {
      if (number === preferred) return { episode, resume: true };
      resume ??= episode;
    }
  }
  if (resume) return { episode: resume, resume: true };
  return first ? { episode: first, resume: false } : null;
}
