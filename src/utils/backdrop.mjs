// ── Detail-page backdrop ─────────────────────────────────────────────────────
// TMDB's `backdrop_path` is the default still, and it can carry burned-in text
// in the user's language. The image list tells us which stills are textless, so
// the hero can prefer one of those and keep the default when it is clean.

const score = (image) =>
  (Number(image?.vote_average) || 0) * 10 +
  Math.min(Number(image?.vote_count) || 0, 50) / 10 +
  (Number(image?.width) >= 1920 ? 1 : 0);

/**
 * @param {string|null} defaultPath  `backdrop_path` of the title
 * @param {Array} backdrops          `images.backdrops` from TMDB
 * @returns {string|null} the path to show
 */
export function pickBackdrop(defaultPath, backdrops = []) {
  const list = (Array.isArray(backdrops) ? backdrops : []).filter(
    (image) => image?.file_path,
  );
  if (!list.length) return defaultPath || null;

  const textless = list.filter((image) => image.iso_639_1 == null);
  const pool = textless.length ? textless : list;

  // The default is TMDB's own pick; keep it whenever it is in the pool.
  const preferred = pool.find((image) => image.file_path === defaultPath);
  if (preferred) return preferred.file_path;

  const best = pool.reduce((a, b) => (score(b) > score(a) ? b : a));
  return best?.file_path || defaultPath || null;
}
