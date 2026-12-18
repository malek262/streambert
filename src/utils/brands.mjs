// ── Brand marks of a title ──────────────────────────────────────────────────
// Pure module (no React, no network) so `node --test` can import it.
//
// A series is carried by a network (Netflix, Apple TV+, tvN…), a film is made
// by a company. TMDB lists both on the title endpoint; a series falls back to
// its production companies only when it has no network at all.

import { normalizeProviderName, providerBrand } from "./providerNames.mjs";

export const MAX_BRAND_LOGOS = 3;

const toLogo = (entry) => ({
  id: entry?.id ?? entry?.provider_id ?? null,
  name: normalizeProviderName(entry?.name ?? entry?.provider_name ?? ""),
  logo: entry?.logo_path ?? null,
});

/** Keep the first entry of every brand, in the order TMDB ranked them. */
function uniqueBrands(entries) {
  const seen = new Set();
  const out = [];
  for (const entry of entries) {
    const logo = toLogo(entry);
    const brand = providerBrand(logo.name);
    if (!brand || seen.has(brand)) continue;
    seen.add(brand);
    out.push(logo);
    if (out.length >= MAX_BRAND_LOGOS) break;
  }
  return out;
}

/**
 * The marks to show for a title.
 * @param {object} data  the TMDB title payload
 * @param {"tv"|"movie"} type
 * @returns {{kind: "network"|"production", logos: Array<{id, name, logo}>}|null}
 */
export function pickBrandLogos(data, type = "movie") {
  if (type === "tv") {
    const networks = uniqueBrands(data?.networks || []);
    if (networks.length) return { kind: "network", logos: networks };
  }
  const companies = uniqueBrands(data?.production_companies || []);
  return companies.length ? { kind: "production", logos: companies } : null;
}
