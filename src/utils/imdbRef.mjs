// ── IMDb row references ─────────────────────────────────────────────────────
// Pure helpers (no React, no storage, no network) so `node --test` can import
// them. Rows come in three shapes:
//   • imdbchart  – one of IMDb's own charts
//   • imdblist   – a public IMDb list the user pasted
//   • imdbsearch – an IMDb title search the user typed

/** IMDb's charts, as rows the Home page can show. */
export const IMDB_CHART_ROWS = [
  {
    id: "imdbTopMovies",
    kind: "imdbchart",
    chartType: "TOP_RATED_MOVIES",
    mediaType: "movie",
    label: "IMDb Top 250 Movies",
    labelKey: "home.rows.imdbTopMovies",
  },
  {
    id: "imdbTopShows",
    kind: "imdbchart",
    chartType: "TOP_RATED_TV_SHOWS",
    mediaType: "tv",
    label: "IMDb Top 250 Series",
    labelKey: "home.rows.imdbTopShows",
  },
  {
    id: "imdbPopularMovies",
    kind: "imdbchart",
    chartType: "MOST_POPULAR_MOVIES",
    mediaType: "movie",
    label: "IMDb Most Popular Movies",
    labelKey: "home.rows.imdbPopularMovies",
  },
  {
    id: "imdbPopularShows",
    kind: "imdbchart",
    chartType: "MOST_POPULAR_TV_SHOWS",
    mediaType: "tv",
    label: "IMDb Most Popular Series",
    labelKey: "home.rows.imdbPopularShows",
  },
];

const LIST_ID = /^ls\d{6,12}$/;

/**
 * Accepts what a user is likely to paste:
 *   https://www.imdb.com/list/ls025718406/
 *   www.imdb.com/list/ls025718406/?ref_=tt_rls_2
 *   ls025718406
 * @returns {{listId: string}|null}
 */
export function parseImdbListReference(input) {
  const text = String(input ?? "").trim().toLowerCase();
  if (!text) return null;
  if (LIST_ID.test(text)) return { listId: text };

  const match = text.match(
    /^(?:https?:\/\/)?(?:www\.)?imdb\.com\/list\/(ls\d{6,12})/,
  );
  return match ? { listId: match[1] } : null;
}

/** Label of a custom IMDb row, used when the list name is not fetched. */
export function imdbRowLabel({ kind, listId, term }) {
  if (kind === "imdblist") return `IMDb list ${listId}`;
  if (kind === "imdbsearch") return `IMDb: ${term}`;
  return "IMDb";
}

const VALID_MEDIA_TYPES = new Set(["movie", "tv", "mixed"]);

/**
 * Validate a user-added IMDb row.
 * @returns {object|null} the row to store, or null when it is unusable
 */
export function sanitizeImdbRow(row) {
  if (!row || typeof row !== "object") return null;
  const mediaType = VALID_MEDIA_TYPES.has(row.mediaType) ? row.mediaType : "mixed";
  const limit = Math.min(200, Math.max(10, Number(row.limit) || 60));
  const label = String(row.label ?? "").trim().slice(0, 80);

  if (row.kind === "imdblist") {
    const listId = String(row.listId ?? "").trim();
    if (!LIST_ID.test(listId)) return null;
    return {
      id: String(row.id || `custom:imdb-${listId}`),
      kind: "imdblist",
      source: "imdb",
      custom: true,
      label: label || imdbRowLabel({ kind: "imdblist", listId }),
      mediaType,
      limit,
      listId,
    };
  }

  if (row.kind === "imdbsearch") {
    const term = String(row.term ?? "").replace(/\s+/g, " ").trim().slice(0, 120);
    if (term.length < 2) return null;
    return {
      id: String(row.id || `custom:imdb-search-${term.toLowerCase()}`),
      kind: "imdbsearch",
      source: "imdb",
      custom: true,
      label: label || imdbRowLabel({ kind: "imdbsearch", term }),
      mediaType,
      limit,
      term,
    };
  }

  return null;
}

/** True for the row kinds this module owns. */
export function isImdbRow(row) {
  return row?.kind === "imdblist" || row?.kind === "imdbsearch" || row?.kind === "imdbchart";
}
