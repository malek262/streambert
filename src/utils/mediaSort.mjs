// ── Client-side sorting ──────────────────────────────────────────────────────
// Sorting must always change the visible order, and in list view it must never
// cost a request: the whole list is already in memory, so the order is computed
// here from the data the payload carries.

import { entrySortValue } from "./mdblistEntry.mjs";

const numberOrNull = (value) => {
  if (value === null || value === undefined || value === "") return null;
  const number = Number(value);
  return Number.isFinite(number) ? number : null;
};

const ratingValue = (item, source, field = "value") =>
  numberOrNull(item?._ratings?.[source]?.[field]);

const dateValue = (item) => {
  const raw = item?.release_date || item?.first_air_date;
  const time = raw ? Date.parse(raw) : NaN;
  return Number.isFinite(time) ? time : null;
};

const titleValue = (item) =>
  String(item?.title || item?.name || "").toLowerCase() || null;

/** Fields read from a TMDB-shaped item. */
const ITEM_FIELDS = {
  rank: null, // original list order
  release: dateValue,
  releasedigital: null,
  added: null,
  popularity: (item) => numberOrNull(item?.popularity),
  tmdbRating: (item) => numberOrNull(item?.vote_average),
  tmdbVotes: (item) => numberOrNull(item?.vote_count),
  imdb: (item) => ratingValue(item, "imdb"),
  imdbVotes: (item) => ratingValue(item, "imdb", "votes"),
  score: (item) =>
    numberOrNull(item?._mdblist?.score) ?? ratingValue(item, "mdblist", "score"),
  scoreAverage: (item) =>
    numberOrNull(item?._mdblist?.score_average) ??
    ratingValue(item, "mdblist", "score"),
  metacritic: (item) => ratingValue(item, "metacritic", "score"),
  tomatoes: (item) => ratingValue(item, "tomatoes", "score"),
  audience: (item) => ratingValue(item, "audience", "score"),
  letterboxd: (item) => ratingValue(item, "letterboxd", "score"),
  rogerebert: (item) => ratingValue(item, "rogerebert"),
  mal: (item) => ratingValue(item, "myanimelist"),
  trakt: (item) => ratingValue(item, "trakt", "score"),
  runtime: (item) => numberOrNull(item?.runtime),
  budget: (item) => numberOrNull(item?.budget),
  revenue: (item) => numberOrNull(item?.revenue),
  title: titleValue,
  random: () => Math.random(),
};

// A rating sort without a votes floor is noise: a title with 9.9 from one vote
// outranks a 9.0 from two hundred thousand. This is the floor every rating
// sort uses unless the caller asks for another one.
export const RATING_SORT_MIN_VOTES = 300;

const RATING_FIELDS = new Set([
  "imdb",
  "imdbrating",
  "tmdbRating",
  "metacritic",
  "tomatoes",
  "audience",
  "letterboxd",
  "rogerebert",
  "mal",
  "trakt",
  "score",
  "scoreAverage",
]);

/** Votes behind an item's rating: IMDb first, TMDB as the fallback. */
export function votesOf(item) {
  return (
    numberOrNull(item?._ratings?.imdb?.votes) ??
    numberOrNull(item?._ratings?.tmdb?.votes) ??
    numberOrNull(item?.vote_count)
  );
}

/** Which client-side field backs a sort key, or null when it cannot be sorted. */
export function clientSortField(sortKey) {
  return Object.prototype.hasOwnProperty.call(ITEM_FIELDS, sortKey)
    ? sortKey
    : null;
}

export function canSortClient(sortKey) {
  return sortKey === "rank" || Boolean(ITEM_FIELDS[sortKey]);
}

/**
 * Value of one item for a sort key.
 * MDBList entries are read from the payload itself; anything TMDB added (for
 * example popularity after enrichment) is used as a fallback.
 */
export function sortValueOf(item, field) {
  if (item?._mdblist) {
    const value = entrySortValue(item._mdblist, field);
    if (value !== null && value !== undefined) return value;
  }
  const extract = ITEM_FIELDS[field];
  return extract ? extract(item) : null;
}

/**
 * Stable sort. Items without a value for the field keep their relative order
 * and are pushed to the end, so a partially rated list still sorts sensibly.
 */
export function sortItems(items, field, order = "desc", { minVotes = 0 } = {}) {
  const list = Array.isArray(items) ? [...items] : [];
  if (!field || field === "rank") return list;

  const direction = order === "asc" ? 1 : -1;
  // A rating from too few votes is not a rating: the item is treated as
  // unrated and keeps its place at the end instead of topping the list.
  const floor = RATING_FIELDS.has(field) ? minVotes : 0;
  return list
    .map((item, index) => {
      const value = sortValueOf(item, field);
      const votes = floor > 0 ? votesOf(item) : null;
      return {
        item,
        index,
        value: votes != null && votes < floor ? null : value,
      };
    })
    .sort((a, b) => {
      const left = a.value;
      const right = b.value;
      if (left == null && right == null) return a.index - b.index;
      if (left == null) return 1;
      if (right == null) return -1;
      if (typeof left === "string" && typeof right === "string") {
        const compared = left.localeCompare(right);
        return compared !== 0 ? compared * direction : a.index - b.index;
      }
      if (left === right) return a.index - b.index;
      return (left < right ? -1 : 1) * direction;
    })
    .map((entry) => entry.item);
}

/**
 * Which sort keys can actually be applied to this data set.
 * A key is offered when at least one item carries a value for it, so the menu
 * never shows a sort that would leave the order untouched.
 */
export function availableSorts(items, keys, sampleSize = 80) {
  const list = Array.isArray(items) ? items : [];
  const sample = list.slice(0, sampleSize);
  return (keys || []).filter((key) => {
    if (key === "rank" || key === "random") return true;
    return sample.some((item) => {
      const value = sortValueOf(item, key);
      return value !== null && value !== undefined;
    });
  });
}
