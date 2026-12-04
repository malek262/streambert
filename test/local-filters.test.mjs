import assert from "node:assert/strict";
import test from "node:test";
import { applyLocalFilters, hasLocalFilters, isFutureDate } from "../src/utils/localFilters.mjs";
import { createModel } from "../src/utils/discoveryModel.mjs";

const item = (overrides) => ({
  id: 1,
  media_type: "movie",
  genre_ids: ["Drama"],
  release_date: "2020-05-01",
  vote_average: 7,
  vote_count: 500,
  ...overrides,
});

test("genres can be required, excluded and combined", () => {
  const items = [
    item({ id: 1, genre_ids: ["Drama", "Crime"] }),
    item({ id: 2, genre_ids: ["Comedy"] }),
    item({ id: 3, genre_ids: ["Drama", "Comedy"] }),
  ];
  assert.deepEqual(
    applyLocalFilters(items, createModel({ genresInclude: ["Drama"] })).map((i) => i.id),
    [1, 3],
  );
  assert.deepEqual(
    applyLocalFilters(items, createModel({ genresInclude: ["Drama", "Comedy"] })).map((i) => i.id),
    [1, 2, 3],
  );
  assert.deepEqual(
    applyLocalFilters(
      items,
      createModel({ genresInclude: ["Drama", "Comedy"], genreMatch: "all" }),
    ).map((i) => i.id),
    [3],
  );
  assert.deepEqual(
    applyLocalFilters(items, createModel({ genresExclude: ["Comedy"] })).map((i) => i.id),
    [1],
  );
});

test("release range, rating, votes and score are applied", () => {
  const items = [
    item({ id: 1, release_date: "2019-01-01", vote_average: 6 }),
    item({ id: 2, release_date: "2021-06-01", vote_average: 8, vote_count: 2000 }),
    item({
      id: 3,
      release_date: "2023-01-01",
      _ratings: { imdb: { value: 9.1, votes: 5000 } },
      _mdblist: { score: 92 },
    }),
  ];
  assert.deepEqual(
    applyLocalFilters(items, createModel({ releaseFrom: "2021", releaseTo: "2023" })).map((i) => i.id),
    [2, 3],
  );
  assert.deepEqual(
    applyLocalFilters(items, createModel({ ratingMin: 8 })).map((i) => i.id),
    [2, 3],
  );
  // the IMDb rating wins over the TMDB average when the payload has one
  assert.deepEqual(
    applyLocalFilters(items, createModel({ ratingMin: 9 })).map((i) => i.id),
    [3],
  );
  assert.deepEqual(
    applyLocalFilters(items, createModel({ votesMin: 1500 })).map((i) => i.id),
    [2, 3],
  );
  assert.deepEqual(
    applyLocalFilters(items, createModel({ scoreMin: 90 })).map((i) => i.id),
    [3],
  );
});

test("unreleased titles are hidden unless the filter is turned off", () => {
  const future = new Date(Date.now() + 30 * 24 * 60 * 60 * 1000).toISOString().slice(0, 10);
  const items = [item({ id: 1 }), item({ id: 2, release_date: future })];
  assert.deepEqual(
    applyLocalFilters(items, createModel()).map((i) => i.id),
    [1],
  );
  assert.deepEqual(
    applyLocalFilters(items, createModel({ releasedOnly: false })).map((i) => i.id),
    [1, 2],
  );
  assert.equal(isFutureDate(future), true);
  assert.equal(isFutureDate("2000-01-01"), false);
  assert.equal(isFutureDate(null), false);
});

test("a model without filters reports nothing to do", () => {
  assert.equal(hasLocalFilters(createModel()), false);
  assert.equal(hasLocalFilters(createModel({ genresInclude: ["Drama"] })), true);
  assert.equal(hasLocalFilters(createModel({ releasedOnly: false })), true);
});
