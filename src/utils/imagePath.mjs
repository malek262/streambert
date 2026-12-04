// ── TMDB image paths ─────────────────────────────────────────────────────────
// MDBList returns full image URLs; the app builds its own sized URLs from a
// path, so a URL is converted back into a path. Used as a fallback when TMDB
// has no poster for a title that MDBList does have one for.

const IMAGE_URL = /\/t\/p\/[^/]+\/(.+)$/;

/**
 * "https://image.tmdb.org/t/p/original/abc.jpg" → "/abc.jpg"
 * @returns {string|null}
 */
export function tmdbPathFromUrl(url) {
  const match = String(url ?? "").match(IMAGE_URL);
  if (!match) return null;
  const path = match[1].split("?")[0];
  return path ? `/${path}` : null;
}
