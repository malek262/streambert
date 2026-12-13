import test from "node:test";
import assert from "node:assert/strict";
import { collectionView, fetchBatch, searchPath, catalogCursor } from "../src/utils/discoveryFlow.mjs";
import { createModel, getPresets, sortOptionsFor, toTmdbFilters } from "../src/utils/discoveryModel.mjs";
import { normalizeEntryRatings } from "../src/utils/mdblistEntry.mjs";

const show = (id, value) => ({ id, media_type: "tv", name: `Show ${id}`, _ratings: { imdb: { value, votes: 10 } } });
const pool = [show(1, 2.4), show(2, 7.3), show(3, 5.1), show(4, null)];

test("TV-only recommendations survive View all; sort the entire pool before paging", () => {
  const view = (sort, order, type = "all") => collectionView(pool, { sort, order }, type).map(x => x.id);
  assert.deepEqual(view("rank", "desc"), [1, 2, 3, 4]);
  assert.deepEqual(view("imdbRating", "desc"), [2, 3, 1, 4]);
  assert.deepEqual(view("imdbRating", "asc"), [1, 3, 2, 4]);
  assert.deepEqual(view("rank", "desc", "movie"), []);
  assert.equal(pool[0].id, 1);
});

test("collection search and filters apply together without replacing the shelf", () => {
  const items = pool.map(item => ({ ...item, vote_average: 8, genre_ids: [18], first_air_date: "2021-01-01" }));
  assert.deepEqual(collectionView(items, { ratingMin: 7, genresInclude: [18] }, "tv", "show 3", "2021"), [items[2]]);
  assert.deepEqual(collectionView(items, {}, "all", "", "2022"), []);
});

test("paging deduplicates, stops at provider end, and never repeats search page one", async () => {
  const paths = [];
  const result = await fetchBatch(async page => {
    paths.push(searchPath("tv", "A & B", "2021", page));
    return { results: [show(1), show(page)], total_pages: 5 };
  }, 4);
  assert.deepEqual(paths, [4, 5].map(page => `/search/tv?query=A+%26+B&page=${page}&first_air_date_year=2021`));
  assert.equal(result.items.length, 3);
  assert.equal(result.hasMore, false);
  assert.equal(result.pager.next, null);
});

test("bounded backfill advances past empty pages and stops at TMDB's cap", async () => {
  const empty = async () => ({ results: [], total_pages: 900 });
  assert.equal((await fetchBatch(empty, 1)).pager.next, 5);
  assert.equal((await fetchBatch(empty, 499)).hasMore, false);
  assert.equal(searchPath("movie", "Dune", "", 3), "/search/movie?query=Dune&page=3");
});

test("cursor pagination must progress even when the server reports has_more", () => {
  assert.equal(catalogCursor({has_more:true}, "a"), null);
  assert.equal(catalogCursor({has_more:true, next_cursor:"a"}, "a"), null);
  assert.equal(catalogCursor({has_more:true, next_cursor:"b"}, "a"), "b");
});

test("provider-specific quick picks and sort names are truthful", () => {
  assert.equal(getPresets("tmdb").some(p => p.id === "score"), false);
  assert.equal(getPresets("mdblist").some(p => p.id === "score"), true);
  assert.equal(sortOptionsFor("mdblist").find(x => x.key === "rating").labelKey, "discover.sorts.imdbrating");
});

test("reversing a local IMDb sort keeps the TMDB candidate pool unchanged", () => {
  const filters = order => toTmdbFilters(createModel({ sort: "imdbRating", order }), "movie", 3);
  assert.deepEqual(filters("asc"), filters("desc"));
  assert.equal(normalizeEntryRatings([{ source: "imdb", score: 73 }]).imdb.value, 7.3);
});
