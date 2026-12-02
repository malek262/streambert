import assert from "node:assert/strict";
import test from "node:test";
import {
  buildDiscoverQuery,
  dedupeMediaItems,
  discoverPath,
  getDiscoverSorts,
  hasNextPage,
  normalizeDiscoverFilters,
} from "../src/utils/discovery.mjs";

test("builds movie discovery query with movie date fields", () => {
  const query = new URLSearchParams(
    buildDiscoverQuery("movie", {
      page: 2,
      sortBy: "vote_average.desc",
      withGenres: [28, 80],
      originCountry: "KR",
      releaseDateGte: "2020-01-01",
      voteAverageGte: 7.5,
      includeAdult: false,
    }),
  );

  assert.equal(query.get("page"), "2");
  assert.equal(query.get("with_genres"), "28,80");
  assert.equal(query.get("primary_release_date.gte"), "2020-01-01");
  assert.equal(query.get("first_air_date.gte"), null);
  assert.equal(query.get("include_adult"), "false");
});

test("builds TV discovery path with TV date fields", () => {
  const path = discoverPath("tv", {
    page: 1,
    releaseDateLte: "2024-12-31",
    watchRegion: "US",
    watchProviders: "8|9",
  });
  const query = new URLSearchParams(new URL(path, "https://test.invalid").search);

  assert.equal(path.startsWith("/discover/tv?"), true);
  assert.equal(query.get("first_air_date.lte"), "2024-12-31");
  assert.equal(query.get("primary_release_date.lte"), null);
  assert.equal(query.get("with_watch_providers"), "8,9");
  assert.equal(query.get("watch_region"), "US");
});

test("uses TV-specific air-date sort values", () => {
  const query = new URLSearchParams(
    buildDiscoverQuery("tv", { sortBy: "first_air_date.desc" }),
  );
  assert.equal(query.get("sort_by"), "first_air_date.desc");
  assert.equal(getDiscoverSorts("tv").includes("first_air_date.asc"), true);
});

test("normalizes filters without mutating the source", () => {
  const raw = { withGenres: [18, null, 80], voteCountGte: 0, includeAdult: false };
  const normalized = normalizeDiscoverFilters(raw);

  assert.deepEqual(raw, {
    withGenres: [18, null, 80],
    voteCountGte: 0,
    includeAdult: false,
  });
  assert.equal(normalized.withGenres, "18,80");
  assert.equal(normalized.voteCountGte, 0);
  assert.equal(normalized.includeAdult, false);
  assert.equal(normalized.watchRegion, "US");
});

test("deduplicates by media type and ignores malformed results", () => {
  const items = dedupeMediaItems([
    { id: 1, media_type: "movie" },
    { id: 1, media_type: "movie", title: "duplicate" },
    { id: 1, media_type: "tv" },
    { title: "missing id" },
  ]);

  assert.deepEqual(
    items.map((item) => `${item.media_type}:${item.id}`),
    ["movie:1", "tv:1"],
  );
});

test("caps pagination at TMDB's supported maximum", () => {
  assert.equal(hasNextPage(1, 3), true);
  assert.equal(hasNextPage(3, 3), false);
  assert.equal(hasNextPage(500, 999), false);
});
