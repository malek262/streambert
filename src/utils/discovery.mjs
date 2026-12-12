import { localDate, localDaysAgo } from "./dates.mjs";

export const MOVIE_DISCOVER_SORTS = [
  "popularity.asc",
  "popularity.desc",
  "vote_average.asc",
  "vote_average.desc",
  "vote_count.asc",
  "vote_count.desc",
  "primary_release_date.desc",
  "primary_release_date.asc",
  "revenue.desc",
  "revenue.asc",
];

export const TV_DISCOVER_SORTS = [
  "popularity.asc",
  "popularity.desc",
  "vote_average.asc",
  "vote_average.desc",
  "vote_count.asc",
  "vote_count.desc",
  "first_air_date.desc",
  "first_air_date.asc",
];

/**
 * Sort values accepted by `buildDiscoverQuery`. Callers that know the media
 * type should use `getDiscoverSorts(type)`; the flat export exists for the few
 * places that only validate a value.
 */
export const DISCOVER_SORTS = [...new Set([...MOVIE_DISCOVER_SORTS, ...TV_DISCOVER_SORTS])];

export function getDiscoverSorts(type) {
  return type === "tv" ? TV_DISCOVER_SORTS : MOVIE_DISCOVER_SORTS;
}

// TMDB's own vocabulary for the filters the model gained.
export const CERTIFICATION_OPTIONS = [
  { value: "G", label: "G" },
  { value: "PG", label: "PG" },
  { value: "PG-13", label: "PG-13" },
  { value: "R", label: "R" },
  { value: "NC-17", label: "NC-17" },
  { value: "NR", label: "Not rated" },
];

export const RELEASE_TYPE_OPTIONS = [
  { value: "1", label: "Premiere" },
  { value: "2", label: "Theatrical (limited)" },
  { value: "3", label: "Theatrical" },
  { value: "4", label: "Digital" },
  { value: "5", label: "Physical" },
  { value: "6", label: "TV" },
];

export const TV_STATUS_OPTIONS = [
  { value: "0", label: "Returning series" },
  { value: "1", label: "Planned" },
  { value: "2", label: "In production" },
  { value: "3", label: "Ended" },
  { value: "4", label: "Cancelled" },
  { value: "5", label: "Pilot" },
];

export const TV_TYPE_OPTIONS = [
  { value: "0", label: "Documentary" },
  { value: "1", label: "News" },
  { value: "2", label: "Miniseries" },
  { value: "3", label: "Reality" },
  { value: "4", label: "Scripted" },
  { value: "5", label: "Talk show" },
  { value: "6", label: "Video" },
];

export const MOVIE_GENRES = [
  { id: 28, name: "Action" },
  { id: 12, name: "Adventure" },
  { id: 16, name: "Animation" },
  { id: 35, name: "Comedy" },
  { id: 80, name: "Crime" },
  { id: 99, name: "Documentary" },
  { id: 18, name: "Drama" },
  { id: 10751, name: "Family" },
  { id: 14, name: "Fantasy" },
  { id: 36, name: "History" },
  { id: 27, name: "Horror" },
  { id: 10402, name: "Music" },
  { id: 9648, name: "Mystery" },
  { id: 10749, name: "Romance" },
  { id: 878, name: "Science Fiction" },
  { id: 10770, name: "TV Movie" },
  { id: 53, name: "Thriller" },
  { id: 10752, name: "War" },
  { id: 37, name: "Western" },
];

export const TV_GENRES = [
  { id: 10759, name: "Action & Adventure" },
  { id: 16, name: "Animation" },
  { id: 35, name: "Comedy" },
  { id: 80, name: "Crime" },
  { id: 99, name: "Documentary" },
  { id: 18, name: "Drama" },
  { id: 10751, name: "Family" },
  { id: 10762, name: "Kids" },
  { id: 9648, name: "Mystery" },
  { id: 10763, name: "News" },
  { id: 10764, name: "Reality" },
  { id: 10765, name: "Sci-Fi & Fantasy" },
  { id: 10766, name: "Soap" },
  { id: 10767, name: "Talk" },
  { id: 10768, name: "War & Politics" },
  { id: 37, name: "Western" },
];

export const ORIGIN_COUNTRIES = [
  { value: "KR", label: "South Korea" },
  { value: "US", label: "United States" },
  { value: "GB", label: "United Kingdom" },
  { value: "JP", label: "Japan" },
  { value: "CN", label: "China" },
  { value: "IN", label: "India" },
  { value: "FR", label: "France" },
  { value: "DE", label: "Germany" },
  { value: "ES", label: "Spain" },
  { value: "IT", label: "Italy" },
];

export const WATCH_REGIONS = ["US", "GB", "CA", "AU", "DE", "FR", "KR", "JP"];

export const LANGUAGE_OPTIONS = [
  { value: "en", label: "English" },
  { value: "ko", label: "Korean" },
  { value: "ja", label: "Japanese" },
  { value: "zh", label: "Chinese" },
  { value: "es", label: "Spanish" },
  { value: "fr", label: "French" },
  { value: "de", label: "German" },
  { value: "hi", label: "Hindi" },
  { value: "it", label: "Italian" },
  { value: "pt", label: "Portuguese" },
  { value: "ar", label: "Arabic" },
];

// Curated TMDB network IDs keep the UI human-readable. Network availability
// is TV production metadata; streaming availability remains provider-based.
export const NETWORK_OPTIONS = [
  { id: 213, name: "Netflix" },
  { id: 453, name: "Hulu" },
  { id: 49, name: "HBO" },
  { id: 174, name: "AMC" },
  { id: 4, name: "BBC" },
  { id: 866, name: "tvN" },
  { id: 885, name: "JTBC" },
  { id: 783, name: "OCN" },
  { id: 2, name: "ABC" },
  { id: 6, name: "NBC" },
  { id: 16, name: "CBS" },
  { id: 19, name: "FOX" },
  { id: 2739, name: "Apple TV+" },
];

export const COMMON_PROVIDER_IDS = {
  Netflix: 8,
  Hulu: 15,
  "Amazon Prime Video": 9,
  "Disney Plus": 337,
  Max: 1899,
  "Apple TV": 350,
};

const DEFAULT_FILTERS = {
  sortBy: "popularity.desc",
  withGenres: "",
  withoutGenres: "",
  originCountry: "",
  originalLanguage: "",
  watchProviders: "",
  watchRegion: "US",
  watchMonetizationTypes: "",
  networks: "",
  voteAverageGte: "",
  voteAverageLte: "",
  voteCountGte: "",
  voteCountLte: "",
  releaseDateGte: "",
  releaseDateLte: "",
  runtimeGte: "",
  runtimeLte: "",
  releasedOnly: false,
  includeAdult: false,
  genreMatch: "any",
  // Filters the model gained: keywords, people, companies, certification,
  // release type and the TV status / type enums.
  withKeywords: "",
  withoutKeywords: "",
  withPeople: "",
  withCompanies: "",
  certification: "",
  certificationCountry: "US",
  releaseType: "",
  tvStatus: "",
  tvType: "",
};

function normalizeList(value) {
  if (Array.isArray(value)) return value.filter(Boolean).join(",");
  return value == null ? "" : String(value).trim();
}

function normalizeIdList(value) {
  return normalizeList(value).replace(/[^0-9|,]/g, "");
}

function normalizeProviderList(value) {
  return normalizeList(value)
    .replace(/[^0-9|,]/g, "")
    .split(/[,|]/)
    .filter(Boolean)
    .join("|");
}

function normalizeGenreList(value) {
  return normalizeList(value)
    .replace(/[^0-9|,]/g, "")
    .replace(/[,|]+/g, (separator) => (separator.includes("|") ? "|" : ","));
}

function normalizeNumber(value, min, max) {
  if (value === "" || value === null || value === undefined) return "";
  const number = Number(value);
  if (!Number.isFinite(number)) return "";
  return Math.min(max, Math.max(min, number));
}

function normalizeYear(value) {
  const raw = String(value ?? "").trim();
  return /^\d{4}(-\d{2}-\d{2})?$/.test(raw) ? raw : "";
}

function normalizeDate(value, endOfYear = false) {
  const raw = String(value ?? "").trim();
  if (/^\d{4}$/.test(raw)) return `${raw}-${endOfYear ? "12-31" : "01-01"}`;
  return raw;
}

export function buildDiscoverQuery(type, filters = {}) {
  const isTv = type === "tv";
  const params = new URLSearchParams();
  const datePrefix = isTv ? "first_air_date" : "primary_release_date";
  const normalized = normalizeDiscoverFilters(filters, type);
  const today = localDate();
  const values = {
    page: normalizeNumber(filters.page || 1, 1, 500),
    sort_by: normalized.sortBy,
    with_genres: normalized.withGenres
      .split(/[,|]/)
      .filter(Boolean)
      .join(normalized.genreMatch === "all" ? "," : "|"),
    without_genres: normalized.withoutGenres
      .split(/[,|]/)
      .filter(Boolean)
      .join("|"),
    with_origin_country: normalized.originCountry,
    with_original_language: normalized.originalLanguage,
    with_watch_providers: normalized.watchProviders,
    watch_region:
      normalized.watchProviders || normalized.watchMonetizationTypes
        ? normalized.watchRegion
        : "",
    with_watch_monetization_types: normalized.watchMonetizationTypes,
    with_networks: isTv ? normalized.networks : "",
    "vote_average.gte": normalized.voteAverageGte,
    "vote_average.lte": normalized.voteAverageLte,
    "vote_count.gte": normalized.voteCountGte,
    "vote_count.lte": normalized.voteCountLte,
    "with_runtime.gte": normalized.runtimeGte,
    "with_runtime.lte": normalized.runtimeLte,
    [`${datePrefix}.gte`]: normalizeDate(normalized.releaseDateGte),
    // "Released only" hides anything that has not come out yet, which is what
    // trending / popular shelves need (TMDB happily lists 2028 titles).
    [`${datePrefix}.lte`]:
      normalizeDate(normalized.releaseDateLte, true) ||
      (normalized.releasedOnly ? today : ""),
    include_adult: normalized.includeAdult,
    with_keywords: normalized.withKeywords,
    without_keywords: normalized.withoutKeywords,
    with_people: normalized.withPeople,
    with_companies: normalized.withCompanies,
    certification: normalized.certification,
    certification_country: normalized.certification ? normalized.certificationCountry : "",
    with_release_type: isTv ? "" : normalized.releaseType,
    with_status: isTv ? normalized.tvStatus : "",
    with_type: isTv ? normalized.tvType : "",
  };

  Object.entries(values).forEach(([key, value]) => {
    if (value !== undefined && value !== null && value !== "") {
      params.set(key, String(value));
    }
  });

  return params.toString();
}

export function discoverPath(type, filters = {}) {
  const kind = type === "tv" ? "tv" : "movie";
  const query = buildDiscoverQuery(kind, filters);
  return `/discover/${kind}${query ? `?${query}` : ""}`;
}

export function normalizeDiscoverFilters(filters = {}, type = "movie") {
  // A TV query must not accept a movie-only sort (`revenue`, `primary_release_date`)
  // and vice versa: TMDB answers 400 for those.
  const sortValues = getDiscoverSorts(type);
  const sortBy = sortValues.includes(filters.sortBy)
    ? filters.sortBy
    : DEFAULT_FILTERS.sortBy;
  return {
    ...DEFAULT_FILTERS,
    sortBy,
    withGenres: normalizeGenreList(filters.withGenres),
    withoutGenres: normalizeGenreList(filters.withoutGenres),
    originCountry: normalizeList(filters.originCountry)
      .toUpperCase()
      .replace(/[^A-Z|,]/g, ""),
    originalLanguage: normalizeList(filters.originalLanguage)
      .toLowerCase()
      .replace(/[^a-z-]/g, "")
      .slice(0, 5),
    watchProviders: normalizeProviderList(filters.watchProviders),
    watchRegion: /^[A-Z]{2}$/.test(filters.watchRegion || "")
      ? filters.watchRegion
      : DEFAULT_FILTERS.watchRegion,
    watchMonetizationTypes: normalizeList(filters.watchMonetizationTypes)
      .toLowerCase()
      .replace(/[^a-z|,]/g, "")
      .split(/[,|]/)
      .filter(Boolean)
      .join(","),
    networks: normalizeIdList(filters.networks),
    voteAverageGte: normalizeNumber(filters.voteAverageGte, 0, 10),
    voteAverageLte: normalizeNumber(filters.voteAverageLte, 0, 10),
    voteCountGte: normalizeNumber(filters.voteCountGte, 0, 100000000),
    voteCountLte: normalizeNumber(filters.voteCountLte, 0, 100000000),
    releaseDateGte: normalizeYear(filters.releaseDateGte),
    releaseDateLte: normalizeYear(filters.releaseDateLte),
    runtimeGte: normalizeNumber(filters.runtimeGte, 0, 600),
    runtimeLte: normalizeNumber(filters.runtimeLte, 0, 600),
    releasedOnly: filters.releasedOnly === true,
    includeAdult: filters.includeAdult === true,
    genreMatch: filters.genreMatch === "all" ? "all" : "any",
    withKeywords: normalizeIdList(filters.withKeywords),
    withoutKeywords: normalizeIdList(filters.withoutKeywords),
    withPeople: normalizeIdList(filters.withPeople),
    withCompanies: normalizeIdList(filters.withCompanies),
    certification: normalizeList(filters.certification)
      .toUpperCase()
      .replace(/[^A-Z0-9-]/g, "")
      .slice(0, 8),
    certificationCountry: /^[A-Z]{2}$/.test(
      String(filters.certificationCountry || "").toUpperCase(),
    )
      ? String(filters.certificationCountry).toUpperCase()
      : DEFAULT_FILTERS.certificationCountry,
    releaseType: normalizeIdList(filters.releaseType),
    tvStatus: normalizeIdList(filters.tvStatus),
    tvType: normalizeIdList(filters.tvType),
  };
}

function dateDaysAgo(days) {
  return localDaysAgo(days);
}

export function getDiscoverPresets(type, watchRegion = "US") {
  const isTv = type === "tv";
  const dateSort = isTv ? "first_air_date.desc" : "primary_release_date.desc";
  const presets = [
    {
      id: "popular",
      labelKey: "discover.presets.popular",
      filters: { sortBy: "popularity.desc", voteCountGte: 100 },
    },
    {
      id: "new",
      labelKey: "discover.presets.new",
      filters: { sortBy: dateSort, releaseDateGte: dateDaysAgo(365) },
    },
    {
      id: "topRated",
      labelKey: "discover.presets.topRated",
      filters: {
        sortBy: "vote_average.desc",
        voteAverageGte: 7,
        voteCountGte: 200,
      },
    },
    {
      id: "streaming",
      labelKey: "discover.presets.streaming",
      filters: {
        sortBy: "popularity.desc",
        watchRegion,
        watchMonetizationTypes: "flatrate",
      },
    },
    {
      id: "netflixPopular",
      labelKey: "discover.presets.netflixPopular",
      filters: {
        sortBy: "popularity.desc",
        watchRegion,
        watchProviders: String(COMMON_PROVIDER_IDS.Netflix),
        watchMonetizationTypes: "flatrate",
      },
    },
    {
      id: "netflixNew",
      labelKey: "discover.presets.netflixNew",
      filters: {
        sortBy: dateSort,
        releaseDateGte: dateDaysAgo(365),
        watchRegion,
        watchProviders: String(COMMON_PROVIDER_IDS.Netflix),
        watchMonetizationTypes: "flatrate",
      },
    },
    {
      id: "huluPopular",
      labelKey: "discover.presets.huluPopular",
      filters: {
        sortBy: "popularity.desc",
        watchRegion,
        watchProviders: String(COMMON_PROVIDER_IDS.Hulu),
        watchMonetizationTypes: "flatrate",
      },
    },
  ];

  if (isTv) {
    presets.push(
      {
        id: "koreanDrama",
        labelKey: "discover.presets.koreanDrama",
        filters: {
          sortBy: "popularity.desc",
          originCountry: "KR",
          originalLanguage: "ko",
          withGenres: "18",
          withoutGenres: "10764,10767,10763,10766",
          voteCountGte: 50,
        },
      },
      {
        id: "koreanCrime",
        labelKey: "discover.presets.koreanCrime",
        filters: {
          sortBy: "popularity.desc",
          originCountry: "KR",
          originalLanguage: "ko",
          withGenres: "80|9648",
          withoutGenres: "10749,35,10764,10767",
          voteAverageGte: 7,
          voteCountGte: 100,
          genreMatch: "any",
        },
      },
    );
  } else {
    presets.push({
      id: "koreanCinema",
      labelKey: "discover.presets.koreanCinema",
      filters: {
        sortBy: "vote_average.desc",
        originCountry: "KR",
        originalLanguage: "ko",
        voteAverageGte: 7,
        voteCountGte: 200,
      },
    });
  }

  return presets;
}

export function dedupeMediaItems(items = []) {
  const seen = new Set();
  return items.filter((item) => {
    if (!item?.id) return false;
    const key = `${item.media_type || "movie"}:${item.id}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

export function hasNextPage(page, totalPages) {
  return Number(page) < Math.min(Number(totalPages) || 1, 500);
}
