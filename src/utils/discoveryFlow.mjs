import { dedupeMediaItems, hasNextPage } from "./discovery.mjs";
import { applyLocalFilters, itemYear } from "./localFilters.mjs";
import { sortItems } from "./mediaSort.mjs";

export function searchPath(type, text, year, page) {
  const params = new URLSearchParams({ query: text, page: String(page) });
  if (year) params.set(type === "tv" ? "first_air_date_year" : "year", year);
  return `/search/${type}?${params}`;
}

export function catalogCursor(pagination, previous) {
  const next = pagination?.next_cursor;
  return pagination?.has_more === true && next && next !== previous ? next : null;
}

// Bound the work for a sparse query. The cursor always points past the last
// inspected page, even if every title was hidden or unreleased.
export async function fetchBatch(read, start = 1, visible = items => items) {
  let items = [];
  let page = start;
  let hasMore;
  for (;;) {
    const data = await read(page);
    items = dedupeMediaItems([...items, ...(data.results || [])]);
    hasMore = hasNextPage(page, data.total_pages);
    if (!hasMore || page - start >= 3 || visible(items).length >= 48) break;
    page += 1;
  }
  return { items, hasMore, pager: { kind: "page", value: page, next: hasMore ? page + 1 : null } };
}

const fields = {
  rating: "tmdbRating", votes: "tmdbVotes", imdbRating: "imdb",
  imdbVotes: "imdbVotes", release: "release", title: "title", popularity: "popularity",
};

export function collectionView(items, model, type, query = "", year = "") {
  const text = query.trim().toLowerCase();
  const matches = items.filter(item =>
    (type === "all" || item.media_type === type) &&
    (!text || String(item.title || item.name || "").toLowerCase().includes(text)) &&
    (!year || String(itemYear(item)) === year),
  );
  const filtered = applyLocalFilters(matches, model, {
    ratingOf: item => item.vote_average ?? null,
    votesOf: item => item.vote_count ?? null,
  });
  return sortItems(filtered, fields[model.sort], model.order);
}
