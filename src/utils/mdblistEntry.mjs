// ── MDBList entries → media items ────────────────────────────────────────────
// Pure module (no React, no network) so it can be unit-tested.
//
// A list response already carries everything a card needs (poster, title, year,
// genres, description, ratings), so cards are built from the payload itself.
// TMDB is only consulted when an entry has no artwork (the keyless public JSON)
// or when the UI wants titles in the user's metadata language.

const IMAGE_URL = /\/t\/p\/[^/]+\/(.+)$/;
const TMDB_PATH = /^\/[A-Za-z0-9._-]+$/;

export const toNumber = (value) => {
  if (typeof value !== "number" && (typeof value !== "string" || !value.trim()))
    return null;
  const number = Number(value);
  return Number.isFinite(number) ? number : null;
};

/**
 * Artwork → TMDB image path.
 * MDBList returns either a full TMDB URL or an already relative file path
 * ("/WGRQ8FpjkDTzivQJ43t94bOuY0.jpg"), so both are accepted.
 */
export function imagePath(value) {
  const raw = String(value ?? "").trim();
  if (!raw) return null;
  if (TMDB_PATH.test(raw)) return raw;
  const match = raw.match(IMAGE_URL);
  if (!match) return null;
  const path = match[1].split("?")[0];
  return path ? `/${path}` : null;
}

/** @deprecated kept for callers that only ever pass full URLs */
export const imagePathFromUrl = imagePath;

/**
 * Media type of an entry, normalised to "movie" | "show".
 * MDBList is not consistent here: the API, the public JSON and the catalog use
 * "show" / "tv" / "series" interchangeably, and some payloads omit the field.
 */
export function entryMediaType(entry) {
  const raw = String(entry?.mediatype ?? entry?.type ?? "").toLowerCase();
  if (raw === "show" || raw === "tv" || raw === "series" || raw === "tvshow") {
    return "show";
  }
  if (raw === "movie" || raw === "film") return "movie";
  // Fall back to the array the entry came from (set by the caller).
  if (entry?._source === "shows") return "show";
  if (entry?._source === "movies") return "movie";
  return "movie";
}

export function entryTmdbId(entry) {
  const id = toNumber(entry?.ids?.tmdb ?? entry?.ids?.tmdbid ?? entry?.id);
  return Number.isInteger(id) && id > 0 ? id : null;
}

const DATE = /^\d{4}-\d{2}-\d{2}$/;

/** Full release date when the payload has one, otherwise null. */
export function entryReleaseDate(entry) {
  const raw = String(
    entry?.released ?? entry?.release_date ?? entry?.first_air_date ?? "",
  ).trim();
  if (DATE.test(raw)) return raw;
  const year = toNumber(entry?.release_year ?? entry?.year);
  if (Number.isInteger(year) && year > 1800) return `${year}-01-01`;
  return null;
}

export function entryYear(entry) {
  const date = entryReleaseDate(entry);
  if (date) return Number(date.slice(0, 4));
  const year = toNumber(entry?.release_year ?? entry?.year);
  return Number.isInteger(year) && year > 1800 ? year : null;
}

/** Genre names, whatever shape the payload uses. */
export function entryGenreNames(entry) {
  const raw = entry?.genres;
  const list = Array.isArray(raw)
    ? raw
    : typeof raw === "string"
      ? raw.split(",")
      : [];
  return [
    ...new Set(
      list
        .map((genre) =>
          typeof genre === "string" ? genre : String(genre?.name ?? genre?.title ?? ""),
        )
        .map((name) => name.trim())
        .filter(Boolean),
    ),
  ];
}

/** Ratings array → { imdb: { value, score, votes }, … } keeping only real values. */
export function normalizeEntryRatings(ratings) {
  if (!Array.isArray(ratings) || !ratings.length) return null;
  const out = {};
  for (const entry of ratings) {
    const source = String(entry?.source || "").toLowerCase();
    if (!source) continue;
    const score = toNumber(entry?.score);
    const value = toNumber(entry?.value) ??
      (source === "imdb" && score != null && score >= 0 && score <= 100 ? score / 10 : null);
    const votes = toNumber(entry?.votes);
    if (value == null && score == null) continue;
    out[source] = { value, score, votes };
  }
  return Object.keys(out).length ? out : null;
}

const RATING_FIELDS = {
  imdb: "imdb",
  imdbrating: "imdb",
  imdbvotes: "imdb",
  metacritic: "metacritic",
  rtomatoes: "tomatoes",
  tomatoes: "tomatoes",
  rtaudience: "audience",
  audience: "audience",
  letterrating: "letterboxd",
  letterboxd: "letterboxd",
  rogerebert: "rogerebert",
  myanimelist: "myanimelist",
  mal: "myanimelist",
  trakt: "trakt",
  tmdb: "tmdb",
};

/** Rating source a sort key reads, or null when the key is not rating based. */
export function ratingSourceForSort(sortKey) {
  return RATING_FIELDS[sortKey] ?? null;
}

const firstNumber = (...values) => {
  for (const value of values) {
    const number = toNumber(value);
    if (number != null) return number;
  }
  return null;
};

/**
 * Sortable value for one entry.
 * @returns {number|string|null} null means "this entry has no value"
 */
export function entrySortValue(entry, sortKey) {
  switch (sortKey) {
    case "rank":
      return firstNumber(entry?.rank, entry?._order);
    case "score":
      return firstNumber(entry?.score, entry?.ratings?.score);
    case "scoreAverage":
      return firstNumber(entry?.score_average, entry?.score);
    case "release":
    case "released": {
      const date = entryReleaseDate(entry);
      const time = date ? Date.parse(date) : NaN;
      return Number.isFinite(time) ? time : null;
    }
    case "releasedigital": {
      const raw = String(entry?.released_digital ?? "").trim();
      const time = DATE.test(raw) ? Date.parse(raw) : NaN;
      return Number.isFinite(time) ? time : null;
    }
    case "added": {
      const raw = String(entry?.added ?? entry?.date_added ?? "").trim();
      const time = raw ? Date.parse(raw) : NaN;
      return Number.isFinite(time) ? time : null;
    }
    case "runtime":
      return firstNumber(entry?.runtime);
    case "budget":
      return firstNumber(entry?.budget);
    case "revenue":
      return firstNumber(entry?.revenue);
    case "title":
      return String(entry?.title ?? "").toLowerCase() || null;
    case "random":
      return Math.random();
    default: {
      const source = ratingSourceForSort(sortKey);
      if (!source) return null;
      const ratings = normalizeEntryRatings(entry?.ratings);
      const rating = ratings?.[source];
      if (!rating) return null;
      if (sortKey === "imdbvotes") return toNumber(rating.votes);
      return toNumber(rating.value) ?? toNumber(rating.score);
    }
  }
}

/** True when the entry can be shown without asking TMDB for anything. */
export function entryIsRenderable(entry) {
  return entryTmdbId(entry) != null && Boolean(entry?.title);
}

/**
 * Entry → the item shape the rest of the app (cards, detail pages) expects.
 * Nothing is invented: fields the payload does not carry stay undefined.
 */
export function entryToItem(entry) {
  const id = entryTmdbId(entry);
  if (id == null) return null;
  const type = entryMediaType(entry) === "show" ? "tv" : "movie";
  const title = String(entry?.title ?? entry?.name ?? "").trim();
  const date = entryReleaseDate(entry);
  const ratings = normalizeEntryRatings(entry?.ratings);
  const genres = entryGenreNames(entry).map((name) => ({ id: name, name }));

  const item = {
    id,
    media_type: type,
    title,
    name: type === "tv" ? title : undefined,
    original_title: title,
    original_name: type === "tv" ? title : undefined,
    poster_path: imagePath(entry?.poster) || entry?.poster_path || null,
    backdrop_path: imagePath(entry?.backdrop) || entry?.backdrop_path || null,
    overview: entry?.description || "",
    genre_ids: genres.map((genre) => genre.id),
    genres,
    _mdblist: entry,
    _ratings: ratings,
    _fromMdblist: true,
  };

  if (date) {
    if (type === "tv") item.first_air_date = date;
    else item.release_date = date;
  }
  const runtime = toNumber(entry?.runtime);
  if (runtime != null) item.runtime = runtime;
  const popularity = toNumber(entry?.popularity);
  if (popularity != null) item.popularity = popularity;
  const imdbId = entry?.imdb_id || entry?.ids?.imdb || null;
  if (imdbId) item.imdb_id = imdbId;
  return item;
}

export function itemsFromEntries(entries) {
  return (entries || []).map(entryToItem).filter(Boolean);
}

/**
 * Genre vocabulary for a list, most used first so the filter menu starts with
 * what the list is actually about.
 */
export function listGenreVocabulary(entries, limit = 40) {
  const counts = new Map();
  for (const entry of entries || []) {
    for (const name of entryGenreNames(entry)) {
      counts.set(name, (counts.get(name) || 0) + 1);
    }
  }
  return [...counts.entries()]
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
    .slice(0, limit)
    .map(([name]) => ({ id: name, name }));
}

/** Media types a list actually contains. */
export function listMediaTypes(entries) {
  const types = new Set();
  for (const entry of entries || []) types.add(entryMediaType(entry));
  return types;
}
