// ── Provider brand names ────────────────────────────────────────────────────
// Pure helper (no React, no network) so `node --test` can import it.

/**
 * The brand behind a provider entry. TMDB lists ad-supported and channel
 * variants as separate providers ("Netflix Standard with Ads", "Max Amazon
 * Channel"), which reads as noise on a page that should say "Netflix".
 */
export function normalizeProviderName(name) {
  return String(name ?? "")
    .replace(/\s*\(?\s*(standard\s+)?with\s+ads\s*\)?$/i, "")
    .replace(/\s+amazon\s+channel$/i, "")
    .replace(/\s*\(\s*with\s+ads\s*\)$/i, "")
    .replace(/\s+/g, " ")
    .trim();
}

export function providerBrand(name) {
  const key = normalizeProviderName(name)
    .toLowerCase()
    .replace(/\+/g, "plus")
    .replace(/[\s.-]+/g, "");
  if (key === "amazonprimevideo") return "primevideo";
  if (key === "netflixstandard" || key === "netflixbasic") return "netflix";
  return key;
}
