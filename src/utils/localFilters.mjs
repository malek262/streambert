// ── Local filtering ──────────────────────────────────────────────────────────
// The unified discovery model applied to items that are already in memory:
// list view (whole list loaded once) and search results. Pure module so the
// behaviour can be unit-tested without React or a network.

const numberOrNull = (value) => {
  if (value === null || value === undefined || value === "") return null;
  const number = Number(value);
  return Number.isFinite(number) ? number : null;
};

const toList = (value) =>
  (Array.isArray(value) ? value : String(value ?? "").split(/[,|]/))
    .map((entry) => String(entry).trim())
    .filter(Boolean);

/** Genre ids of an item: TMDB ids, or names for MDBList-built items. */
export function itemGenreIds(item) {
  if (Array.isArray(item?.genre_ids) && item.genre_ids.length) {
    return item.genre_ids.map((id) => String(id));
  }
  if (Array.isArray(item?.genres) && item.genres.length) {
    return item.genres.map((genre) => String(genre?.id ?? genre?.name ?? ""));
  }
  return [];
}

export function itemDate(item) {
  return item?.release_date || item?.first_air_date || null;
}

export function itemYear(item) {
  const date = itemDate(item);
  if (date) {
    const year = Number(String(date).slice(0, 4));
    if (Number.isInteger(year) && year > 1800) return year;
  }
  const year = numberOrNull(item?._mdblist?.release_year);
  return year != null ? year : null;
}

/** IMDb when the payload has it, TMDB otherwise. */
export function itemRating(item) {
  return (
    numberOrNull(item?._ratings?.imdb?.value) ?? numberOrNull(item?.vote_average)
  );
}

export function itemVotes(item) {
  return (
    numberOrNull(item?._ratings?.imdb?.votes) ?? numberOrNull(item?.vote_count)
  );
}

export function itemScore(item) {
  return (
    numberOrNull(item?._mdblist?.score) ??
    numberOrNull(item?._ratings?.mdblist?.score)
  );
}

export function isFutureDate(date) {
  if (!date) return false;
  const today = new Date();
  today.setHours(0, 0, 0, 0);
  const value = new Date(date);
  return Number.isFinite(value.getTime()) && value > today;
}

const startOf = (value) => {
  const raw = String(value ?? "").trim();
  if (!raw) return null;
  if (/^\d{4}$/.test(raw)) return `${raw}-01-01`;
  return /^\d{4}-\d{2}-\d{2}$/.test(raw) ? raw : null;
};

const endOf = (value) => {
  const raw = String(value ?? "").trim();
  if (!raw) return null;
  if (/^\d{4}$/.test(raw)) return `${raw}-12-31`;
  return /^\d{4}-\d{2}-\d{2}$/.test(raw) ? raw : null;
};

/**
 * Apply the model's filters to a list of items.
 * @param {Array} items
 * @param {object} model  unified discovery model
 * @param {{genreNames?: Record<string,string>, ratingOf?: Function, votesOf?: Function, scoreOf?: Function}} options
 * @returns {Array} the items that satisfy every active filter
 */
export function applyLocalFilters(items, model, options = {}) {
  const list = Array.isArray(items) ? items : [];
  const include = toList(model?.genresInclude);
  const exclude = toList(model?.genresExclude);
  const matchAll = model?.genreMatch === "all";
  const from = startOf(model?.releaseFrom);
  const to = endOf(model?.releaseTo);
  const ratingMin = numberOrNull(model?.ratingMin);
  const ratingMax = numberOrNull(model?.ratingMax);
  const votesMin = numberOrNull(model?.votesMin);
  const scoreMin = numberOrNull(model?.scoreMin);
  const scoreMax = numberOrNull(model?.scoreMax);
  const releasedOnly = model?.releasedOnly !== false;
  const ratingOf = options.ratingOf || itemRating;
  const votesOf = options.votesOf || itemVotes;
  const scoreOf = options.scoreOf || itemScore;

  return list.filter((item) => {
    if (include.length || exclude.length) {
      const ids = new Set(itemGenreIds(item));
      if (include.length) {
        const hits = include.filter((id) => ids.has(id)).length;
        if (matchAll ? hits < include.length : hits === 0) return false;
      }
      if (exclude.length && exclude.some((id) => ids.has(id))) return false;
    }

    if (from || to) {
      const date = itemDate(item);
      if (!date) return false;
      if (from && date < from) return false;
      if (to && date > to) return false;
    }

    if (ratingMin != null || ratingMax != null) {
      const rating = ratingOf(item);
      if (rating == null) return false;
      if (ratingMin != null && rating < ratingMin) return false;
      if (ratingMax != null && rating > ratingMax) return false;
    }

    if (votesMin != null) {
      const votes = votesOf(item);
      if (votes == null || votes < votesMin) return false;
    }

    if (scoreMin != null || scoreMax != null) {
      const score = scoreOf(item);
      if (score == null) return false;
      if (scoreMin != null && score < scoreMin) return false;
      if (scoreMax != null && score > scoreMax) return false;
    }

    if (releasedOnly && isFutureDate(itemDate(item))) return false;
    return true;
  });
}

/** True when the model asks for anything the local filters can act on. */
export function hasLocalFilters(model) {
  if (!model) return false;
  return Boolean(
    toList(model.genresInclude).length ||
      toList(model.genresExclude).length ||
      model.releaseFrom ||
      model.releaseTo ||
      numberOrNull(model.ratingMin) != null ||
      numberOrNull(model.ratingMax) != null ||
      numberOrNull(model.votesMin) != null ||
      numberOrNull(model.scoreMin) != null ||
      numberOrNull(model.scoreMax) != null ||
      model.releasedOnly === false,
  );
}
