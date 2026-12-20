import assert from "node:assert/strict";
import test from "node:test";
import { viewAllCategory } from "../src/utils/rowCategory.mjs";

const items = [{ id: 1, media_type: "movie" }];
const options = { title: "Row", items };
const openable = new Set([
  "recommended",
  "trending",
  "topRated",
  "imdbchart",
  "imdblist",
  "imdbsearch",
  "discover",
  "mdblist",
]);

// The shapes homeLayout.js builds.
const rows = [
  { id: "recommended", label: "Recommended for You" },
  { id: "continue", label: "Continue Watching" },
  { id: "top10", label: "Top 10 Today" },
  { id: "trendingMovies", label: "Trending Movies" },
  { id: "trendingTV", label: "Trending Series" },
  { id: "topRated", label: "Top Rated" },
  {
    id: "koreanCinema",
    kind: "discover",
    mediaType: "movie",
    filters: { originCountry: "KR" },
  },
  {
    id: "genre:action-tv",
    kind: "discover",
    mediaType: "tv",
    filters: { withGenres: "10759" },
  },
  {
    id: "mdblist:garycrawfordgc/latest-tv-shows",
    kind: "mdblist",
    mediaType: "tv",
    list: { username: "garycrawfordgc", slug: "latest-tv-shows" },
  },
  { id: "imdb:1", kind: "imdblist", listId: "ls1", mediaType: "movie" },
  { id: "imdb:2", kind: "imdbchart", chartType: "top", mediaType: "all" },
  { id: "imdb:3", kind: "imdbsearch", term: "dune", mediaType: "movie" },
];

test("every row opens in a mode the Discover page can feed, except the two that are already whole", () => {
  for (const row of rows) {
    const category = viewAllCategory(row, options);
    if (row.id === "continue" || row.id === "top10") {
      assert.equal(category, null, row.id);
      continue;
    }
    assert.ok(openable.has(category.kind), `${row.id} → ${category.kind}`);
    assert.equal(category.id, row.id);
    assert.equal(category.title, "Row");
    assert.equal(category.preview, items);
  }
});

test("each row kind keeps the data its loader needs", () => {
  assert.deepEqual(viewAllCategory({ id: "trendingTV" }, options), {
    id: "trendingTV",
    title: "Row",
    preview: items,
    kind: "trending",
    mediaType: "tv",
  });
  assert.deepEqual(viewAllCategory({ id: "recommended" }, options), {
    id: "recommended",
    title: "Row",
    preview: items,
    kind: "recommended",
    mediaType: "all",
  });
  const genre = rows[7];
  assert.deepEqual(viewAllCategory(genre, options), {
    id: genre.id,
    title: "Row",
    preview: items,
    kind: "discover",
    mediaType: "tv",
    filters: genre.filters,
  });
  const list = rows[8];
  assert.deepEqual(viewAllCategory(list, options), {
    id: list.id,
    title: "Row",
    preview: items,
    kind: "mdblist",
    row: list,
    mediaType: "tv",
  });
  const imdb = rows[9];
  assert.deepEqual(viewAllCategory(imdb, options), {
    id: "imdb:1",
    title: "Row",
    preview: items,
    kind: "imdblist",
    row: imdb,
    mediaType: "movie",
  });
});

test("an unknown row and a missing row get no link", () => {
  assert.equal(viewAllCategory({ id: "mystery" }, options), null);
  assert.equal(viewAllCategory(null, options), null);
});
