// ── Client-side sorting ──────────────────────────────────────────────────────
// Sorting must always change the visible order. When a list arrives through the
// keyless public JSON (no API key, or the daily quota is spent) the server
// cannot sort it, so the order is computed here from the data we do have.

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

/** sort key → value extractor (null means "not available client-side") */
const FIELDS = {
  rank: null, // original list order
  release: dateValue,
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
  runtime: (item) => numberOrNull(item?.runtime),
  budget: (item) => numberOrNull(item?.budget),
  revenue: (item) => numberOrNull(item?.revenue),
  title: titleValue,
  random: () => Math.random(),
};

/** Which client-side field backs a sort key, or null when it cannot be sorted. */
export function clientSortField(sortKey) {
  return Object.prototype.hasOwnProperty.call(FIELDS, sortKey)
    ? sortKey
    : null;
}

export function canSortClient(sortKey) {
  return sortKey === "rank" || Boolean(FIELDS[sortKey]);
}

/**
 * Stable sort. Items without a value for the field keep their relative order
 * and are pushed to the end, so a partially rated list still sorts sensibly.
 */
export function sortItems(items, field, order = "desc") {
  const list = Array.isArray(items) ? [...items] : [];
  if (!field || field === "rank") return list;
  const extract = FIELDS[field];
  if (!extract) return list;

  const direction = order === "asc" ? 1 : -1;
  return list
    .map((item, index) => ({ item, index, value: extract(item) }))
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
