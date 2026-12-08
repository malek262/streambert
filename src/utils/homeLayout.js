// ── Home Page Layout Utilities ────────────────────────────────────────────────
// Shared between SettingsPage (editing) and HomePage (reading).
//
// Three kinds of rows live here:
//   • built-in TMDB rows (trending, top rated, curated discover shelves)
//   • curated MDBList rows (official / popular public lists, readable without
//     an API key through MDBList's public JSON)
//   • rows the user added (their own MDBList lists, any public list URL, or a
//     saved genre shelf)

import { IMDB_CHART_ROWS, isImdbRow, sanitizeImdbRow } from "./imdbRef.mjs";
import { storage } from "./storage";

export const HOME_ROWS = [
  { id: "recommended", label: "Recommended for You" },
  { id: "continue", label: "Continue Watching" },
  // Ranked row with numerals: the one shelf every competitor has and this app
  // was missing.
  { id: "top10", label: "Top 10 Today", labelKey: "home.rows.top10" },
  { id: "trendingMovies", label: "Trending Movies" },
  { id: "trendingTV", label: "Trending Series" },
  { id: "topRated", label: "Top Rated" },
  {
    id: "koreanCinema",
    label: "Korean Cinema: Popular",
    labelKey: "home.rows.koreanCinema",
    kind: "discover",
    mediaType: "movie",
    filters: {
      originCountry: "KR",
      originalLanguage: "ko",
      sortBy: "popularity.desc",
      voteAverageGte: 7,
      voteCountGte: 100,
    },
  },
  {
    id: "koreanTopCinema",
    label: "Korean Cinema: Top Rated",
    labelKey: "home.rows.koreanTopCinema",
    kind: "discover",
    mediaType: "movie",
    filters: {
      originCountry: "KR",
      originalLanguage: "ko",
      sortBy: "vote_average.desc",
      voteAverageGte: 7.5,
      voteCountGte: 300,
    },
  },
  {
    id: "koreanDrama",
    label: "K-Drama: Popular",
    labelKey: "home.rows.koreanDrama",
    kind: "discover",
    mediaType: "tv",
    filters: {
      originCountry: "KR",
      originalLanguage: "ko",
      withGenres: "18",
      withoutGenres: "10764,10767,10763,10766",
      sortBy: "popularity.desc",
      voteAverageGte: 6.5,
      voteCountGte: 50,
    },
  },
  {
    id: "koreanRomance",
    label: "K-Drama: Romance",
    labelKey: "home.rows.koreanRomance",
    kind: "discover",
    mediaType: "tv",
    filters: {
      originCountry: "KR",
      originalLanguage: "ko",
      withGenres: "10749",
      withoutGenres: "10764,10767",
      sortBy: "popularity.desc",
      voteAverageGte: 6.5,
      voteCountGte: 50,
    },
  },
  {
    id: "koreanCrime",
    label: "K-Drama: Crime & Mystery",
    labelKey: "home.rows.koreanCrime",
    kind: "discover",
    mediaType: "tv",
    filters: {
      originCountry: "KR",
      originalLanguage: "ko",
      withGenres: "80|9648",
      withoutGenres: "10749,35,10764,10767",
      genreMatch: "any",
      sortBy: "popularity.desc",
      voteAverageGte: 7,
      voteCountGte: 100,
    },
  },
];

// ── Curated genre shelves (TMDB discover, no API key needed) ─────────────────
const genreRow = (id, label, labelKey, mediaType, genres, extra = {}) => ({
  id: `genre:${id}`,
  kind: "discover",
  mediaType,
  label,
  labelKey,
  defaultVisible: false,
  filters: {
    withGenres: genres,
    sortBy: "popularity.desc",
    voteCountGte: 150,
    ...extra,
  },
});

export const GENRE_ROWS = [
  genreRow("action-movies", "Action & Adventure Movies", "home.rows.genreActionMovies", "movie", "28,12"),
  genreRow("thriller-movies", "Thrillers", "home.rows.genreThrillerMovies", "movie", "53"),
  genreRow("horror-movies", "Horror", "home.rows.genreHorrorMovies", "movie", "27"),
  genreRow("comedy-movies", "Comedies", "home.rows.genreComedyMovies", "movie", "35"),
  genreRow("scifi-movies", "Sci-Fi & Fantasy", "home.rows.genreSciFiMovies", "movie", "878,14"),
  genreRow("animation-movies", "Animation", "home.rows.genreAnimationMovies", "movie", "16"),
  genreRow("documentary-movies", "Documentaries", "home.rows.genreDocumentaryMovies", "movie", "99", {
    voteCountGte: 50,
  }),
  genreRow("action-tv", "Action & Adventure Series", "home.rows.genreActionTv", "tv", "10759"),
  genreRow("crime-tv", "Crime & Mystery Series", "home.rows.genreCrimeTv", "tv", "80,9648"),
  genreRow("comedy-tv", "Comedy Series", "home.rows.genreComedyTv", "tv", "35"),
  genreRow("scifi-tv", "Sci-Fi & Fantasy Series", "home.rows.genreSciFiTv", "tv", "10765"),
  genreRow("animation-tv", "Animated Series", "home.rows.genreAnimationTv", "tv", "16"),
];

// ── Curated MDBList rows ─────────────────────────────────────────────────────
// Public lists, readable without an API key (mdblist.com/lists/<user>/<slug>/json).
// With a key the same rows are read through the API, which also returns
// ratings and supports sorting / filtering.
const mdblistRow = (username, slug, label, mediaType, defaultVisible = false, extra = {}) => ({
  id: `mdblist:${username}/${slug}`,
  kind: "mdblist",
  source: "mdblist",
  label,
  mediaType,
  defaultVisible,
  limit: 60,
  list: { username, slug },
  ...extra,
});

export const MDBLIST_ROWS = [
  mdblistRow(
    "linaspurinis",
    "top-watched-movies-of-the-week",
    "Top Watched Movies of the Week",
    "movie",
    true,
  ),
  mdblistRow(
    "snoak",
    "latest-movies-digital-release",
    "Latest Digital Releases",
    "movie",
    true,
  ),
  mdblistRow("garycrawfordgc", "latest-tv-shows", "Latest TV Shows", "tv", true),
  mdblistRow(
    "linaspurinis",
    "latest-certified-fresh-releases",
    "Certified Fresh Releases",
    "mixed",
    true,
  ),
  mdblistRow("garycrawfordgc", "top-movies-of-the-week", "Top Movies of the Week", "movie"),
  mdblistRow("snoak", "trending-movies", "Trending Movies · MDBList", "movie"),
  mdblistRow("garycrawfordgc", "top-movies", "Top Movies", "movie"),
  mdblistRow("garycrawfordgc", "netflix-movies", "Netflix Movies", "movie"),
  mdblistRow("garycrawfordgc", "netflix-shows", "Netflix Series", "tv"),
  mdblistRow("garycrawfordgc", "hbo-shows", "HBO Series", "tv"),
  mdblistRow("garycrawfordgc", "disney-shows", "Disney+ Series", "tv"),
  mdblistRow("garycrawfordgc", "amazon-prime-shows", "Prime Video Series", "tv"),
  mdblistRow("hdlists", "mindfuck-movies", "Mind-Bending Movies", "movie"),
];

// ── Custom rows ──────────────────────────────────────────────────────────────

const VALID_MEDIA_TYPES = new Set(["movie", "tv", "mixed"]);

function sanitizeList(list) {
  if (!list || typeof list !== "object") return null;
  const listId = Number(list.listId);
  if (Number.isInteger(listId) && listId > 0) {
    return { listId, external: list.external === true };
  }
  const username = String(list.username ?? "").trim();
  const slug = String(list.slug ?? "").trim();
  if (!username || !slug) return null;
  if (!/^[a-z0-9][a-z0-9._-]*$/i.test(username)) return null;
  if (!/^[a-z0-9][a-z0-9._-]*$/i.test(slug)) return null;
  return { username, slug };
}

export function sanitizeCustomRow(row) {
  if (!row || typeof row !== "object") return null;
  if (isImdbRow(row)) return sanitizeImdbRow(row);
  const list = sanitizeList(row.list);
  if (!list) return null;
  const mediaType = VALID_MEDIA_TYPES.has(row.mediaType) ? row.mediaType : "mixed";
  const label = String(row.label ?? "").trim().slice(0, 80);
  if (!label) return null;
  return {
    id: String(row.id || `custom:${Date.now().toString(36)}`),
    kind: "mdblist",
    source: "mdblist",
    custom: true,
    label,
    mediaType,
    limit: Math.min(200, Math.max(10, Number(row.limit) || 60)),
    list,
  };
}

export function loadCustomRows() {
  const saved = storage.get("homeCustomRows");
  if (!Array.isArray(saved)) return [];
  const seen = new Set();
  const rows = [];
  for (const row of saved) {
    const clean = sanitizeCustomRow(row);
    if (!clean || seen.has(clean.id)) continue;
    seen.add(clean.id);
    rows.push(clean);
  }
  return rows;
}

export function saveCustomRows(rows) {
  storage.set("homeCustomRows", rows);
}

/** Labels the user typed for a row (built-in rows can be renamed too). */
export function loadRowLabels() {
  const saved = storage.get("homeRowLabels");
  return saved && typeof saved === "object" && !Array.isArray(saved) ? saved : {};
}

export function setRowLabel(id, label) {
  const labels = loadRowLabels();
  const value = String(label ?? "").trim().slice(0, 80);
  if (value) labels[id] = value;
  else delete labels[id];
  storage.set("homeRowLabels", labels);
  notifyRowsChanged();
}

export function loadRemovedRows() {
  const saved = storage.get("homeRemovedRows");
  return Array.isArray(saved) ? saved.filter((id) => typeof id === "string") : [];
}

function saveRemovedRows(ids) {
  storage.set("homeRemovedRows", ids);
}

// IMDb's own charts are available rows, off by default: enabling them is the
// user's call, not a silent change to their Home page.
const IMDB_ROWS = IMDB_CHART_ROWS.map((row) => ({ ...row, defaultVisible: false }));

const BUILTIN_ROWS = [...HOME_ROWS, ...GENRE_ROWS, ...MDBLIST_ROWS, ...IMDB_ROWS];

function defaultVisible(row) {
  return row.defaultVisible !== false;
}

export function getAllRows() {
  const removed = new Set(loadRemovedRows());
  return [...BUILTIN_ROWS, ...loadCustomRows()].filter((row) => !removed.has(row.id));
}

export function loadHomeLayout() {
  const labels = loadRowLabels();
  const rows = getAllRows().map((row) =>
    labels[row.id]
      ? { ...row, label: labels[row.id], labelKey: undefined }
      : row,
  );
  const knownIds = new Set(rows.map((r) => r.id));
  const savedOrder = storage.get("homeRowOrder");
  const savedVisible = storage.get("homeRowVisible");
  const validOrder = Array.isArray(savedOrder) ? savedOrder : null;
  const validVisible =
    savedVisible && typeof savedVisible === "object" && !Array.isArray(savedVisible)
      ? savedVisible
      : null;

  const defaultOrder = rows.map((r) => r.id);
  const order = validOrder
    ? [
        ...validOrder.filter((id) => knownIds.has(id)),
        ...defaultOrder.filter((id) => !validOrder.includes(id)),
      ]
    : defaultOrder;

  const visible = Object.fromEntries(
    rows.map((row) => [
      row.id,
      validVisible && row.id in validVisible
        ? validVisible[row.id] !== false
        : defaultVisible(row),
    ]),
  );

  const rowById = Object.fromEntries(rows.map((row) => [row.id, row]));
  return { order, visible, rows, rowById };
}

export function saveHomeLayout(order, visible) {
  storage.set("homeRowOrder", order);
  storage.set("homeRowVisible", visible);
  if (typeof window !== "undefined") {
    window.dispatchEvent(new CustomEvent("streambert:home-layout-changed"));
  }
}

function notifyRowsChanged() {
  if (typeof window !== "undefined") {
    window.dispatchEvent(new CustomEvent("streambert:home-layout-changed"));
  }
}

/** Add (or replace) a user row and append it to the end of the order. */
export function addCustomRow(row) {
  const clean = sanitizeCustomRow(row);
  if (!clean) return null;
  const rows = loadCustomRows().filter((existing) => existing.id !== clean.id);
  rows.push(clean);
  saveCustomRows(rows);

  const order = storage.get("homeRowOrder");
  const visible = storage.get("homeRowVisible") || {};
  const nextOrder = Array.isArray(order) ? [...order, clean.id] : null;
  if (nextOrder) storage.set("homeRowOrder", nextOrder);
  storage.set("homeRowVisible", { ...visible, [clean.id]: true });
  notifyRowsChanged();
  return clean;
}

export function updateCustomRow(id, patch) {
  const rows = loadCustomRows();
  const index = rows.findIndex((row) => row.id === id);
  if (index === -1) return null;
  const clean = sanitizeCustomRow({ ...rows[index], ...patch, id });
  if (!clean) return null;
  rows[index] = clean;
  saveCustomRows(rows);
  notifyRowsChanged();
  return clean;
}

/** Remove a row entirely (built-in or custom). */
export function removeRow(id) {
  const custom = loadCustomRows();
  if (custom.some((row) => row.id === id)) {
    saveCustomRows(custom.filter((row) => row.id !== id));
  } else if (BUILTIN_ROWS.some((row) => row.id === id)) {
    const removed = new Set(loadRemovedRows());
    removed.add(id);
    saveRemovedRows([...removed]);
  }
  const order = storage.get("homeRowOrder");
  if (Array.isArray(order)) {
    storage.set("homeRowOrder", order.filter((rowId) => rowId !== id));
  }
  notifyRowsChanged();
}

export function resetHomeLayout() {
  storage.remove("homeRowOrder");
  storage.remove("homeRowVisible");
  storage.remove("homeRemovedRows");
  storage.remove("homeRowLabels");
  saveCustomRows([]);
  saveHomeViewMode("grid");
  notifyRowsChanged();
  return loadHomeLayout();
}

/** "carousel" (legacy spotlight) | "grid" (two full rows, default) */
export function loadHomeViewMode() {
  const mode = storage.get("homeViewMode");
  return mode === "carousel" ? "carousel" : "grid";
}

export function saveHomeViewMode(mode) {
  storage.set("homeViewMode", mode === "carousel" ? "carousel" : "grid");
}

export function loadStartPage() {
  return storage.get("startPage") || "home";
}
