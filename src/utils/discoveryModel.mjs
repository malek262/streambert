// ── Unified discovery model ──────────────────────────────────────────────────
// One filter model drives two backends:
//   • TMDB discover   – metadata filters, watch providers, networks
//   • MDBList catalog – IMDb-driven sorting and the MDBList score
// Pure module (no React / network) so the mapping can be unit-tested.

import { normalizeDiscoverFilters } from "./discovery.mjs";
import { localDate, localDaysAgo } from "./dates.mjs";

export const BACKENDS = ["tmdb", "mdblist"];

export const DEFAULT_MODEL = {
  backend: "tmdb",
  sort: "popularity",
  order: "desc",
  genresInclude: [],
  genresExclude: [],
  genreMatch: "any",
  releaseFrom: "",
  releaseTo: "",
  ratingMin: "",
  ratingMax: "",
  votesMin: "",
  scoreMin: "",
  scoreMax: "",
  language: "",
  country: "",
  runtimeMin: "",
  runtimeMax: "",
  providers: [],
  watchRegion: "US",
  monetization: "",
  network: "",
  includeAdult: false,
  releasedOnly: true,
  // Filters the model gained (TMDB only).
  keywordsInclude: [],
  keywordsExclude: [],
  people: [],
  companies: [],
  certification: "",
  certificationCountry: "US",
  releaseType: "",
  tvStatus: "",
  tvType: "",
};

// ── Sorts ────────────────────────────────────────────────────────────────────
// `tmdb` uses the sort_by value; `mdblist` uses catalog sort + sort_order.
export const SORT_OPTIONS = [
  {
    key: "popularity",
    labelKey: "discover.sorts.popularity",
    tmdb: { movie: "popularity", tv: "popularity" },
    mdblist: "tmdbpopular",
  },
  // IMDb first: it is the rating the app shows on every card. TMDB cannot sort
  // by IMDb, so these two order the loaded results with the ratings the app
  // already has; `client` names the field in mediaSort.mjs.
  {
    key: "imdbRating",
    labelKey: "discover.sorts.imdbRating",
    tmdb: null,
    mdblist: null,
    client: "imdb",
  },
  {
    key: "imdbVotes",
    labelKey: "discover.sorts.imdbVotes",
    tmdb: null,
    mdblist: null,
    client: "imdbVotes",
  },
  {
    key: "rating",
    labelKey: "discover.sorts.rating",
    tmdb: { movie: "vote_average", tv: "vote_average" },
    mdblist: "imdbrating",
  },
  {
    key: "votes",
    labelKey: "discover.sorts.votes",
    tmdb: { movie: "vote_count", tv: "vote_count" },
    mdblist: "imdbvotes",
  },
  {
    key: "release",
    labelKey: "discover.sorts.release",
    tmdb: { movie: "primary_release_date", tv: "first_air_date" },
    mdblist: "released",
  },
  {
    key: "score",
    labelKey: "discover.sorts.score",
    tmdb: null,
    mdblist: "score",
  },
  {
    key: "revenue",
    labelKey: "discover.sorts.revenue",
    tmdb: { movie: "revenue", tv: null },
    mdblist: null,
  },
  {
    key: "metacritic",
    labelKey: "discover.sorts.metacritic",
    tmdb: null,
    mdblist: "metacritic",
  },
  {
    key: "tomatoes",
    labelKey: "discover.sorts.tomatoes",
    tmdb: null,
    mdblist: "rtomatoes",
  },
  {
    key: "letterboxd",
    labelKey: "discover.sorts.letterboxd",
    tmdb: null,
    mdblist: "letterrating",
  },
  {
    key: "title",
    labelKey: "discover.sorts.title",
    tmdb: null,
    mdblist: "title",
  },
];

/**
 * @param {string} backend  "tmdb" | "mdblist"
 * @param {string} mediaType
 * @param {object} options  { clientSorts } — the IMDb sorts need the ratings
 *                          store, so a caller without an MDBList key hides them
 */
export function sortOptionsFor(backend, mediaType = "movie", { clientSorts = true } = {}) {
  const type = mediaType === "tv" ? "tv" : "movie";
  return SORT_OPTIONS.filter((option) => {
    // The MDBList backend already sorts by IMDb rating and votes server-side.
    if (option.client) return clientSorts && backend !== "mdblist";
    return backend === "mdblist" ? !!option.mdblist : !!option.tmdb?.[type];
  }).map((option) => {
    if (backend === "mdblist" && ["rating", "votes"].includes(option.key)) {
      return { ...option, labelKey: `discover.sorts.${option.mdblist}` };
    }
    return option;
  });
}

/** mediaSort field behind a client-only sort key, or null. */
export function clientSortFieldOf(sortKey) {
  return SORT_OPTIONS.find((option) => option.key === sortKey)?.client || null;
}

export function resolveSort(model, mediaType = "movie") {
  const type = mediaType === "tv" ? "tv" : "movie";
  const order = model.order === "asc" ? "asc" : "desc";
  if (model.backend === "mdblist") {
    const option =
      SORT_OPTIONS.find((entry) => entry.key === model.sort && entry.mdblist) ||
      SORT_OPTIONS.find((entry) => entry.key === "popularity");
    return { sort: option.mdblist, sortOrder: order };
  }
  if (clientSortFieldOf(model.sort)) return { sortBy: "popularity.desc" };
  const option =
    SORT_OPTIONS.find((entry) => entry.key === model.sort && entry.tmdb?.[type]) ||
    SORT_OPTIONS.find((entry) => entry.key === "popularity");
  return { sortBy: `${option.tmdb[type]}.${order}` };
}

// ── Filters available per backend ────────────────────────────────────────────

export const FILTER_KEYS = [
  "genre",
  "keyword",
  "releaseDate",
  "rating",
  "score",
  "votes",
  "language",
  "country",
  "runtime",
  "providers",
  "network",
  "adult",
  "releaseStatus",
];

const BACKEND_FILTERS = {
  tmdb: new Set([
    "genre",
    "keyword",
    "releaseDate",
    "rating",
    "votes",
    "language",
    "country",
    "runtime",
    "providers",
    "network",
    "adult",
    "releaseStatus",
  ]),
  mdblist: new Set([
    "genre",
    "releaseDate",
    // The API cannot filter by rating or votes, so these two are applied to the
    // rows it returns, using the ratings the payload carries.
    "rating",
    "votes",
    "score",
    "language",
    "country",
    "runtime",
    "releaseStatus",
  ]),
};

export function supportsFilter(backend, key, mediaType = "movie") {
  if (!BACKEND_FILTERS[backend]?.has(key)) return false;
  if (key === "network" && mediaType !== "tv") return false;
  return true;
}

// ── Normalisation ────────────────────────────────────────────────────────────

const toStringList = (value) =>
  (Array.isArray(value) ? value : String(value ?? "").split(/[,|]/))
    .map((entry) => String(entry).trim())
    .filter(Boolean);

const toNumber = (value, min, max) => {
  if (value === "" || value === null || value === undefined) return "";
  const number = Number(value);
  if (!Number.isFinite(number)) return "";
  return Math.min(max, Math.max(min, number));
};

const toDate = (value) => {
  const raw = String(value ?? "").trim();
  if (/^\d{4}$/.test(raw)) return raw;
  if (/^\d{4}-\d{2}-\d{2}$/.test(raw)) return raw;
  return "";
};

/** YYYY or YYYY-MM-DD → YYYY-MM-DD (MDBList wants full dates). */
export function toFullDate(value, endOfRange = false) {
  const raw = toDate(value);
  if (!raw) return "";
  if (raw.length === 4) return `${raw}-${endOfRange ? "12-31" : "01-01"}`;
  return raw;
}

export function createModel(partial = {}) {
  const source = { ...DEFAULT_MODEL, ...(partial || {}) };
  return {
    backend: BACKENDS.includes(source.backend) ? source.backend : "tmdb",
    sort: String(source.sort || "popularity"),
    order: source.order === "asc" ? "asc" : "desc",
    genresInclude: toStringList(source.genresInclude),
    genresExclude: toStringList(source.genresExclude),
    genreMatch: source.genreMatch === "all" ? "all" : "any",
    releaseFrom: toDate(source.releaseFrom),
    releaseTo: toDate(source.releaseTo),
    ratingMin: toNumber(source.ratingMin, 0, 10),
    ratingMax: toNumber(source.ratingMax, 0, 10),
    votesMin: toNumber(source.votesMin, 0, 1_000_000),
    scoreMin: toNumber(source.scoreMin, 0, 100),
    scoreMax: toNumber(source.scoreMax, 0, 100),
    language: String(source.language ?? "").trim().toLowerCase(),
    country: String(source.country ?? "").trim().toUpperCase(),
    runtimeMin: toNumber(source.runtimeMin, 0, 600),
    runtimeMax: toNumber(source.runtimeMax, 0, 600),
    providers: toStringList(source.providers),
    watchRegion: /^[A-Z]{2}$/.test(String(source.watchRegion || ""))
      ? String(source.watchRegion)
      : "US",
    monetization: String(source.monetization ?? "").trim(),
    network: String(source.network ?? "").trim(),
    includeAdult: source.includeAdult === true,
    releasedOnly: source.releasedOnly !== false,
    keywordsInclude: toStringList(source.keywordsInclude),
    keywordsExclude: toStringList(source.keywordsExclude),
    people: toStringList(source.people),
    companies: toStringList(source.companies),
    certification: String(source.certification ?? "")
      .trim()
      .toUpperCase()
      .replace(/[^A-Z0-9-]/g, ""),
    certificationCountry: /^[A-Z]{2}$/.test(
      String(source.certificationCountry || "").toUpperCase(),
    )
      ? String(source.certificationCountry).toUpperCase()
      : "US",
    releaseType: String(source.releaseType ?? "").trim(),
    tvStatus: String(source.tvStatus ?? "").trim(),
    tvType: String(source.tvType ?? "").trim(),
  };
}

/** Change backend, dropping what the other backend cannot express. */
export function switchBackend(model, backend) {
  const next = createModel({ ...model, backend });
  if (backend === "mdblist") {
    // Genre vocabularies differ (TMDB ids vs MDBList slugs), so selections are
    // cleared rather than silently reinterpreted.
    next.genresInclude = [];
    next.genresExclude = [];
    next.providers = [];
    next.monetization = "";
    next.network = "";
    next.includeAdult = false;
    // Rating and votes are kept as they are: the catalog payload carries every
    // rating source, so the same intent is applied locally. Reinterpreting a
    // 7.5 rating as "score 75" would filter by a different number.
  } else {
    next.genresInclude = [];
    next.genresExclude = [];
    if (next.scoreMin !== "" && next.ratingMin === "") {
      next.ratingMin = Number((Number(next.scoreMin) / 10).toFixed(1));
    }
    if (next.scoreMax !== "" && next.ratingMax === "") {
      next.ratingMax = Number((Number(next.scoreMax) / 10).toFixed(1));
    }
    next.scoreMin = "";
    next.scoreMax = "";
  }
  if (!sortOptionsFor(backend, "movie").some((option) => option.key === next.sort)) {
    next.sort = "popularity";
  }
  return next;
}

// ── Active filters (chips) ───────────────────────────────────────────────────

/**
 * @param {object} model
 * @param {{genreNames?: Record<string,string>, mediaType?: string}} ctx
 * @returns {Array<{key: string, kind: string, values: object}>}
 */
export function activeFilters(model, ctx = {}) {
  const names = ctx.genreNames || {};
  const mediaType = ctx.mediaType || "movie";
  const out = [];

  if (model.genresInclude.length || model.genresExclude.length) {
    out.push({
      key: "genre",
      kind: "genre",
      values: {
        include: model.genresInclude.map((id) => names[id] || id),
        exclude: model.genresExclude.map((id) => names[id] || id),
        match: model.genreMatch,
      },
    });
  }
  if (model.releaseFrom || model.releaseTo) {
    out.push({
      key: "releaseDate",
      kind: "range",
      values: { from: model.releaseFrom, to: model.releaseTo },
    });
  }
  if (model.ratingMin !== "" || model.ratingMax !== "") {
    out.push({
      key: "rating",
      kind: "range",
      values: { min: model.ratingMin, max: model.ratingMax },
    });
  }
  if (model.scoreMin !== "" || model.scoreMax !== "") {
    out.push({
      key: "score",
      kind: "range",
      values: { min: model.scoreMin, max: model.scoreMax },
    });
  }
  if (model.keywordsInclude.length || model.keywordsExclude.length) {
    out.push({
      key: "keyword",
      kind: "keyword",
      values: {
        include: model.keywordsInclude,
        exclude: model.keywordsExclude,
      },
    });
  }
  if (model.votesMin !== "") {
    out.push({ key: "votes", kind: "min", values: { min: model.votesMin } });
  }
  if (model.language) {
    out.push({ key: "language", kind: "single", values: { value: model.language } });
  }
  if (model.country) {
    out.push({ key: "country", kind: "single", values: { value: model.country } });
  }
  if (model.runtimeMin !== "" || model.runtimeMax !== "") {
    out.push({
      key: "runtime",
      kind: "range",
      values: { min: model.runtimeMin, max: model.runtimeMax },
    });
  }
  if (model.providers.length || model.monetization) {
    out.push({
      key: "providers",
      kind: "providers",
      values: {
        providers: model.providers,
        monetization: model.monetization,
        region: model.watchRegion,
      },
    });
  }
  if (model.network && mediaType === "tv") {
    out.push({ key: "network", kind: "single", values: { value: model.network } });
  }
  if (model.includeAdult) {
    out.push({ key: "adult", kind: "flag", values: { value: true } });
  }
  if (!model.releasedOnly) {
    out.push({ key: "releaseStatus", kind: "flag", values: { value: false } });
  }
  return out;
}

export function clearFilter(model, key) {
  const next = createModel(model);
  switch (key) {
    case "genre":
      next.genresInclude = [];
      next.genresExclude = [];
      next.genreMatch = "any";
      break;
    case "keyword":
      next.keywordsInclude = [];
      next.keywordsExclude = [];
      break;
    case "releaseDate":
      next.releaseFrom = "";
      next.releaseTo = "";
      break;
    case "rating":
      next.ratingMin = "";
      next.ratingMax = "";
      break;
    case "score":
      next.scoreMin = "";
      next.scoreMax = "";
      break;
    case "votes":
      next.votesMin = "";
      break;
    case "language":
      next.language = "";
      break;
    case "country":
      next.country = "";
      break;
    case "runtime":
      next.runtimeMin = "";
      next.runtimeMax = "";
      break;
    case "providers":
      next.providers = [];
      next.monetization = "";
      break;
    case "network":
      next.network = "";
      break;
    case "adult":
      next.includeAdult = false;
      break;
    case "releaseStatus":
      next.releasedOnly = true;
      break;
    default:
      break;
  }
  return next;
}

// ── Backend mapping ──────────────────────────────────────────────────────────

const TMDB_SORT_FIELDS = {
  popularity: "popularity",
  vote_average: "rating",
  vote_count: "votes",
  primary_release_date: "release",
  first_air_date: "release",
  revenue: "revenue",
};

/** TMDB-shaped filters (home rows, saved shelves) → the unified model. */
export function fromTmdbFilters(filters = {}, mediaType = "movie") {
  const normalized = normalizeDiscoverFilters(filters, mediaType);
  const [field, order] = String(normalized.sortBy || "popularity.desc").split(".");
  return createModel({
    backend: "tmdb",
    sort: TMDB_SORT_FIELDS[field] || "popularity",
    order: order === "asc" ? "asc" : "desc",
    genresInclude: normalized.withGenres.split(/[,|]/).filter(Boolean),
    genresExclude: normalized.withoutGenres.split(/[,|]/).filter(Boolean),
    genreMatch: normalized.genreMatch,
    releaseFrom: normalized.releaseDateGte,
    releaseTo: normalized.releaseDateLte,
    ratingMin: normalized.voteAverageGte,
    ratingMax: normalized.voteAverageLte,
    votesMin: normalized.voteCountGte,
    language: normalized.originalLanguage,
    country: normalized.originCountry,
    runtimeMin: normalized.runtimeGte,
    runtimeMax: normalized.runtimeLte,
    providers: normalized.watchProviders.split("|").filter(Boolean),
    watchRegion: normalized.watchRegion,
    monetization: normalized.watchMonetizationTypes,
    network: normalized.networks,
    includeAdult: normalized.includeAdult,
    releasedOnly: true,
    keywordsInclude: normalized.withKeywords.split(/[,|]/).filter(Boolean),
    keywordsExclude: normalized.withoutKeywords.split(/[,|]/).filter(Boolean),
    people: normalized.withPeople.split(/[,|]/).filter(Boolean),
    companies: normalized.withCompanies.split(/[,|]/).filter(Boolean),
    certification: normalized.certification,
    certificationCountry: normalized.certificationCountry,
    releaseType: normalized.releaseType,
    tvStatus: normalized.tvStatus,
    tvType: normalized.tvType,
  });
}

/**
 * True when the user asked for something the plain category endpoints
 * (trending / top rated / recommendations) cannot express.
 */
export function hasCustomFilters(model) {
  if (activeFilters(model).length > 0) return true;
  if (model.sort !== "popularity" || model.order !== "desc") return true;
  return false;
}

/** Model → the filter object `fetchDiscover` (TMDB) understands. */
export function toTmdbFilters(model, mediaType = "movie", page = 1) {
  const { sortBy } = resolveSort(model, mediaType);
  return {
    ...normalizeDiscoverFilters(
      {
      sortBy,
      withGenres: model.genresInclude.join(","),
      withoutGenres: model.genresExclude.join(","),
      genreMatch: model.genreMatch,
      originCountry: model.country,
      originalLanguage: model.language,
      watchProviders: model.providers.join("|"),
      watchRegion: model.watchRegion,
      watchMonetizationTypes: model.monetization,
      networks: mediaType === "tv" ? model.network : "",
      voteAverageGte: model.ratingMin,
      voteAverageLte: model.ratingMax,
      voteCountGte: model.votesMin,
      releaseDateGte: model.releaseFrom,
      releaseDateLte: model.releaseTo,
      runtimeGte: model.runtimeMin,
      runtimeLte: model.runtimeMax,
      includeAdult: model.includeAdult,
      releasedOnly: model.releasedOnly,
      withKeywords: model.keywordsInclude.join(","),
      withoutKeywords: model.keywordsExclude.join(","),
      withPeople: model.people.join(","),
      withCompanies: model.companies.join(","),
      certification: model.certification,
      certificationCountry: model.certificationCountry,
      releaseType: model.releaseType,
      tvStatus: model.tvStatus,
      tvType: model.tvType,
      },
      mediaType,
    ),
    // normalizeDiscoverFilters drops pagination, so it is re-attached here.
    page,
  };
}

/**
 * Model → MDBList catalog parameters.
 *
 * MDBList counts every distinct parameter combination against a per-plan
 * catalog allowance, and a combination that includes "today" changes every
 * day. So the implicit "released only" boundary is sent as the end of the
 * current year instead: it is stable for a year, it keeps far-future titles off
 * page one, and the exact day is applied locally from TMDB's release date.
 */
export function toMdblistParams(model, mediaType = "movie", { limit = 100, cursor } = {}) {
  const { sort, sortOrder } = resolveSort(model, mediaType);
  const yearEnd = model.releasedOnly ? `${localDate().slice(0, 4)}-12-31` : undefined;
  return {
    type: mediaType === "tv" ? "show" : "movie",
    genre: model.genresInclude.join(","),
    genreMode: model.genreMatch === "all" ? "and" : undefined,
    country: model.country ? model.country.toLowerCase() : "",
    language: model.language,
    scoreMin: model.scoreMin === "" ? undefined : Math.round(Number(model.scoreMin)),
    scoreMax: model.scoreMax === "" ? undefined : Math.round(Number(model.scoreMax)),
    releasedFrom: toFullDate(model.releaseFrom) || undefined,
    releasedTo: toFullDate(model.releaseTo, true) || yearEnd,
    runtimeMin: model.runtimeMin === "" ? undefined : Number(model.runtimeMin),
    runtimeMax: model.runtimeMax === "" ? undefined : Number(model.runtimeMax),
    sort,
    sortOrder: sortOrder === "asc" ? "asc" : undefined,
    // Poster and every rating source come with the row, so the IMDb rating and
    // vote filters (and the card badges) need no extra request.
    append: "poster,ratings_all",
    limit,
    cursor: cursor || undefined,
  };
}

// ── List view (a single MDBList list) ───────────────────────────────────────
// A list is fetched once, in full, and then sorted / filtered / paged in
// memory. `client` is the field the renderer sorts by; `mdblist` is the server
// sort name, kept for reference. Options whose data the payload does not carry
// are dropped at runtime by `availableSorts`, so the menu never offers a sort
// that would leave the order untouched.

export const LIST_SORT_OPTIONS = [
  { key: "rank", labelKey: "discover.sorts.rank", mdblist: "rank", client: "rank" },
  { key: "score", labelKey: "discover.sorts.score", mdblist: "score", client: "score" },
  {
    key: "scoreAverage",
    labelKey: "discover.sorts.scoreAverage",
    mdblist: "score_average",
    client: "scoreAverage",
  },
  { key: "release", labelKey: "discover.sorts.release", mdblist: "released", client: "release" },
  {
    key: "releasedigital",
    labelKey: "discover.sorts.releasedigital",
    mdblist: "releasedigital",
    client: "releasedigital",
  },
  { key: "imdbrating", labelKey: "discover.sorts.imdbrating", mdblist: "imdbrating", client: "imdbrating" },
  { key: "imdbvotes", labelKey: "discover.sorts.imdbvotes", mdblist: "imdbvotes", client: "imdbvotes" },
  { key: "imdbpopular", labelKey: "discover.sorts.imdbpopular", mdblist: "imdbpopular", client: "imdbpopular" },
  { key: "tmdbpopular", labelKey: "discover.sorts.popularity", mdblist: "tmdbpopular", client: "tmdbpopular" },
  { key: "metacritic", labelKey: "discover.sorts.metacritic", mdblist: "metacritic", client: "metacritic" },
  { key: "rtomatoes", labelKey: "discover.sorts.tomatoes", mdblist: "rtomatoes", client: "rtomatoes" },
  { key: "rtaudience", labelKey: "discover.sorts.rtaudience", mdblist: "rtaudience", client: "rtaudience" },
  { key: "letterrating", labelKey: "discover.sorts.letterboxd", mdblist: "letterrating", client: "letterrating" },
  { key: "rogerebert", labelKey: "discover.sorts.rogerebert", mdblist: "rogerebert", client: "rogerebert" },
  { key: "myanimelist", labelKey: "discover.sorts.myanimelist", mdblist: "myanimelist", client: "myanimelist" },
  { key: "trakt", labelKey: "discover.sorts.trakt", mdblist: "trakt", client: "trakt" },
  { key: "runtime", labelKey: "discover.sorts.runtime", mdblist: "runtime", client: "runtime" },
  { key: "budget", labelKey: "discover.sorts.budget", mdblist: "budget", client: "budget" },
  { key: "revenue", labelKey: "discover.sorts.revenue", mdblist: "revenue", client: "revenue" },
  { key: "title", labelKey: "discover.sorts.title", mdblist: "title", client: "title" },
  { key: "added", labelKey: "discover.sorts.added", mdblist: "added", client: "added" },
  { key: "random", labelKey: "discover.sorts.random", mdblist: "random", client: "random" },
];

/**
 * Filters a list view can express. Everything is applied locally: the payload
 * carries genres, release year, ratings and the MDBList score.
 */
export const LIST_FILTER_KEYS = [
  "genre",
  "releaseDate",
  "rating",
  "votes",
  "score",
  "releaseStatus",
];

/** Filters that can be applied to search results once they are on screen. */
export const SEARCH_FILTER_KEYS = [
  "genre",
  "releaseDate",
  "rating",
  "votes",
  "releaseStatus",
];

/**
 * Sort options for a list view.
 * @param {{clientOnly?: boolean}} options  clientOnly: the list came from the
 *   public JSON, which carries no ratings, so only data-free sorts are offered.
 */
export function listSortOptions({ clientOnly = false } = {}) {
  const ratingBacked = new Set([
    "score",
    "scoreAverage",
    "imdbrating",
    "imdbvotes",
    "imdbpopular",
    "metacritic",
    "rtomatoes",
    "rtaudience",
    "letterrating",
    "rogerebert",
    "myanimelist",
    "trakt",
    "releasedigital",
    "added",
  ]);
  return LIST_SORT_OPTIONS.filter(
    (option) => !clientOnly || !ratingBacked.has(option.key),
  );
}

export function toListSort(model) {
  const option = LIST_SORT_OPTIONS.find((entry) => entry.key === model.sort);
  return {
    sort: option?.mdblist || "rank",
    order: model.order === "asc" ? "asc" : "desc",
    client: option?.client ?? "rank",
  };
}

/** MDBList catalog entries → the shape `hydrateItems` expects. */
export function catalogEntries(payload, mediaType = "movie") {
  const rows = Array.isArray(payload?.movies)
    ? payload.movies
    : Array.isArray(payload?.shows)
      ? payload.shows
      : [];
  const toNumber = (value) => {
    if (value === null || value === undefined || value === "") return null;
    const number = Number(value);
    return Number.isFinite(number) ? number : null;
  };
  return rows
    .map((row, index) => {
      const tmdbId = toNumber(row?.ids?.tmdbid ?? row?.ids?.tmdb ?? row?.id);
      const imdbId = /^tt\d{6,10}$/.test(String(row?.ids?.imdbid ?? row?.ids?.imdb ?? ""))
        ? String(row?.ids?.imdbid ?? row?.ids?.imdb)
        : null;
      return {
        id: tmdbId,
        ids: { tmdb: tmdbId, imdb: imdbId },
        imdb_id: imdbId,
        mediatype: mediaType === "tv" || row?.type === "show" ? "show" : "movie",
        title: row?.title || "",
        release_year: toNumber(row?.year),
        rank: index + 1,
        // A score of 0 is a real value, not "missing".
        score: toNumber(row?.score),
        score_average: toNumber(row?.score_average),
        // With `append_to_response=ratings_all` the row carries every source;
        // dropping it here is what used to leave the rating filters empty.
        ratings: Array.isArray(row?.ratings) ? row.ratings : null,
      };
    })
    // An IMDb id is enough: the resolver can still find the title on TMDB.
    .filter((entry) => (entry.id != null && entry.id > 0) || entry.imdb_id);
}

// ── Presets ──────────────────────────────────────────────────────────────────

const daysAgo = (days) => localDaysAgo(days);

/** Quick picks, expressed in the unified model. */
export function getPresets(backend, mediaType = "movie") {
  const isTv = mediaType === "tv";
  const presets = [
    {
      id: "popular",
      labelKey: "discover.presets.popular",
      patch: { sort: "popularity", votesMin: 100, scoreMin: 60 },
    },
    {
      id: "new",
      labelKey: "discover.presets.new",
      patch: { sort: "release", releaseFrom: daysAgo(365) },
    },
    {
      id: "topRated",
      labelKey: "discover.presets.topRated",
      patch: { sort: "rating", ratingMin: 7, votesMin: 200, scoreMin: 75 },
    },
    {
      id: "score",
      labelKey: "discover.presets.topScore",
      patch: { sort: "score", scoreMin: 80 },
    },
  ];

  if (backend === "tmdb") {
    presets.push(
      {
        id: "streaming",
        labelKey: "discover.presets.streaming",
        patch: { sort: "popularity", monetization: "flatrate" },
      },
      {
        id: "netflixPopular",
        labelKey: "discover.presets.netflixPopular",
        patch: {
          sort: "popularity",
          providers: ["8"],
          monetization: "flatrate",
        },
      },
      {
        id: "netflixNew",
        labelKey: "discover.presets.netflixNew",
        patch: {
          sort: "release",
          releaseFrom: daysAgo(365),
          providers: ["8"],
          monetization: "flatrate",
        },
      },
      {
        id: "huluPopular",
        labelKey: "discover.presets.huluPopular",
        patch: {
          sort: "popularity",
          providers: ["15"],
          monetization: "flatrate",
        },
      },
    );
  }

  if (isTv) {
    presets.push(
      {
        id: "koreanDrama",
        labelKey: "discover.presets.koreanDrama",
        patch: {
          sort: "popularity",
          country: "KR",
          language: "ko",
          genresInclude: backend === "tmdb" ? ["18"] : ["drama"],
          votesMin: 50,
          scoreMin: 65,
        },
      },
      {
        id: "koreanCrime",
        labelKey: "discover.presets.koreanCrime",
        patch: {
          sort: "popularity",
          country: "KR",
          language: "ko",
          genresInclude: backend === "tmdb" ? ["80", "9648"] : ["crime", "mystery"],
          ratingMin: 7,
          votesMin: 100,
          scoreMin: 70,
        },
      },
    );
  } else {
    presets.push({
      id: "koreanCinema",
      labelKey: "discover.presets.koreanCinema",
      patch: {
        sort: "rating",
        country: "KR",
        language: "ko",
        ratingMin: 7,
        votesMin: 200,
        scoreMin: 70,
      },
    });
  }

  return presets.filter((preset) => backend === "mdblist" || preset.id !== "score");
}

/** Apply a quick pick, dropping whatever the active backend cannot express. */
export function applyPreset(model, preset, mediaType = "movie") {
  const backend = model?.backend === "mdblist" ? "mdblist" : "tmdb";
  const next = createModel({ ...DEFAULT_MODEL, backend, ...(preset?.patch || {}) });
  if (backend === "mdblist") {
    next.votesMin = "";
    next.providers = [];
    next.monetization = "";
    next.network = "";
    next.includeAdult = false;
    next.ratingMin = "";
    next.ratingMax = "";
  } else {
    next.scoreMin = "";
    next.scoreMax = "";
  }
  if (!supportsFilter(backend, "network", mediaType)) next.network = "";
  if (!sortOptionsFor(backend, mediaType).some((option) => option.key === next.sort)) {
    next.sort = "popularity";
  }
  return next;
}
