// ── Home Page Layout Utilities ────────────────────────────────────────────────
// Shared between SettingsPage (editing) and HomePage (reading).

import { storage } from "./storage";

export const HOME_ROWS = [
  { id: "recommended", label: "Recommended for You" },
  { id: "continue", label: "Continue Watching" },
  { id: "trendingMovies", label: "Trending Movies" },
  { id: "trendingTV", label: "Trending Series" },
  { id: "topRated", label: "Top Rated" },
  {
    id: "koreanAction",
    label: "Korean Action & Crime",
    labelKey: "home.rows.koreanAction",
    kind: "discover",
    mediaType: "movie",
    filters: {
      withGenres: "28|80|53",
      originCountry: "KR",
      originalLanguage: "ko",
      sortBy: "vote_average.desc",
      voteAverageGte: 7,
      voteCountGte: 100,
    },
  },
  {
    id: "koreanDrama",
    label: "Korean Psychological Drama",
    labelKey: "home.rows.koreanDrama",
    kind: "discover",
    mediaType: "tv",
    filters: {
      withGenres: "18,9648,80",
      withoutGenres: "10749,35,10764,10767",
      originCountry: "KR",
      originalLanguage: "ko",
      sortBy: "vote_average.desc",
      voteAverageGte: 7,
      voteCountGte: 100,
    },
  },
];

const DEFAULT_ROW_ORDER = HOME_ROWS.map((r) => r.id);
const DEFAULT_ROW_VISIBLE = Object.fromEntries(
  HOME_ROWS.map((r) => [r.id, true]),
);

export function loadHomeLayout() {
  const savedOrder = storage.get("homeRowOrder");
  const savedVisible = storage.get("homeRowVisible");
  const knownIds = new Set(HOME_ROWS.map((r) => r.id));
  const validOrder = Array.isArray(savedOrder) ? savedOrder : null;
  const validVisible =
    savedVisible && typeof savedVisible === "object" && !Array.isArray(savedVisible)
      ? savedVisible
      : null;

  const order = validOrder
    ? [
        ...validOrder.filter((id) => knownIds.has(id)),
        ...DEFAULT_ROW_ORDER.filter((id) => !validOrder.includes(id)),
      ]
    : DEFAULT_ROW_ORDER;

  const visible = validVisible
    ? { ...DEFAULT_ROW_VISIBLE, ...validVisible }
    : DEFAULT_ROW_VISIBLE;

  return { order, visible };
}

export function saveHomeLayout(order, visible) {
  storage.set("homeRowOrder", order);
  storage.set("homeRowVisible", visible);
}

/** "carousel" (default) | "list" */
export function loadHomeViewMode() {
  return storage.get("homeViewMode") || "carousel";
}

export function saveHomeViewMode(mode) {
  storage.set("homeViewMode", mode);
}

export function loadStartPage() {
  return storage.get("startPage") || "home";
}
