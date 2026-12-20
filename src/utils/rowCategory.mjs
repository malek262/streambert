// ── "View all" target of a home row ─────────────────────────────────────────
// The Discover page can open a row in full when it knows how the row is fed:
//   • discover rows  → browse mode with the row's TMDB filters (paged)
//   • mdblist rows   → list mode (client-side filter, sort and paging)
//   • IMDb rows      → shelf mode fed by the row definition
//   • trending / top rated / recommended → shelf mode fed by TMDB or MDBList
// Continue Watching is a personal strip and Top 10 is already the whole list.
//
// Pure module (no React) so `node --test` can import it.

const IMDB_KINDS = new Set(["imdbchart", "imdblist", "imdbsearch"]);

export function viewAllCategory(row, { title, items = [] } = {}) {
  if (!row || row.id === "continue" || row.id === "top10") return null;
  const base = { id: row.id, title, preview: items };
  if (row.kind === "discover") {
    return {
      ...base,
      kind: "discover",
      mediaType: row.mediaType,
      filters: row.filters,
    };
  }
  if (row.kind === "mdblist") {
    return { ...base, kind: "mdblist", row, mediaType: row.mediaType };
  }
  if (IMDB_KINDS.has(row.kind)) {
    return { ...base, kind: row.kind, row, mediaType: row.mediaType };
  }
  if (row.id === "trendingMovies" || row.id === "trendingTV") {
    return {
      ...base,
      kind: "trending",
      mediaType: row.id === "trendingTV" ? "tv" : "movie",
    };
  }
  if (row.id === "topRated" || row.id === "recommended") {
    return { ...base, kind: row.id, mediaType: "all" };
  }
  return null;
}
