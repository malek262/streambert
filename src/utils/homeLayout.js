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
  if (typeof window !== "undefined") {
    window.dispatchEvent(new CustomEvent("streambert:home-layout-changed"));
  }
}

export function resetHomeLayout() {
  const order = [...DEFAULT_ROW_ORDER];
  const visible = { ...DEFAULT_ROW_VISIBLE };
  saveHomeLayout(order, visible);
  saveHomeViewMode("carousel");
  return { order, visible };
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
