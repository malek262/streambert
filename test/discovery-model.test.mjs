import assert from "node:assert/strict";
import test from "node:test";
import {
  activeFilters,
  applyPreset,
  catalogEntries,
  clearFilter,
  createModel,
  fromTmdbFilters,
  getPresets,
  hasCustomFilters,
  LIST_FILTER_KEYS,
  SEARCH_FILTER_KEYS,
  listSortOptions,
  sortOptionsFor,
  supportsFilter,
  switchBackend,
  toFullDate,
  toListSort,
  toMdblistParams,
  toTmdbFilters,
  clientSortFieldOf,
  resolveSort,
} from "../src/utils/discoveryModel.mjs";
import { buildDiscoverQuery } from "../src/utils/discovery.mjs";
import { measureColumns, shelfCapacity } from "../src/utils/shelfLayout.mjs";
import { parseListReference } from "../src/utils/mdblistRef.mjs";

test("the default model hides unreleased titles and reports no active filter", () => {
  const model = createModel();
  assert.equal(model.releasedOnly, true);
  assert.equal(activeFilters(model).length, 0);
  assert.equal(hasCustomFilters(model), false);
});

test("every active filter is reported with values a chip can show", () => {
  const model = createModel({
    genresInclude: ["28", "80"],
    genresExclude: ["27"],
    genreMatch: "all",
    releaseFrom: "2020",
    ratingMin: 7,
    votesMin: 500,
    language: "ko",
    country: "kr",
    runtimeMin: 90,
    providers: ["8"],
    monetization: "flatrate",
    includeAdult: true,
    releasedOnly: false,
  });
  const filters = activeFilters(model, {
    genreNames: { 28: "Action", 80: "Crime", 27: "Horror" },
  });
  const keys = filters.map((filter) => filter.key);
  assert.deepEqual(keys, [
    "genre",
    "releaseDate",
    "rating",
    "votes",
    "language",
    "country",
    "runtime",
    "providers",
    "adult",
    "releaseStatus",
  ]);
  const genre = filters.find((filter) => filter.key === "genre");
  assert.deepEqual(genre.values.include, ["Action", "Crime"]);
  assert.deepEqual(genre.values.exclude, ["Horror"]);
  assert.equal(genre.values.match, "all");
  assert.equal(hasCustomFilters(model), true);
});

test("clearing one filter leaves the others untouched", () => {
  const model = createModel({ genresInclude: ["28"], ratingMin: 7, votesMin: 100 });
  const next = clearFilter(model, "rating");
  assert.deepEqual(next.genresInclude, ["28"]);
  assert.equal(next.ratingMin, "");
  assert.equal(next.votesMin, 100);
});

test("maps the model onto TMDB discover parameters", () => {
  const model = createModel({
    genresInclude: ["28", "12"],
    genresExclude: ["27"],
    genreMatch: "all",
    country: "KR",
    language: "ko",
    ratingMin: 7,
    ratingMax: 9,
    votesMin: 300,
    releaseFrom: "2020",
    releaseTo: "2024",
    runtimeMin: 90,
    runtimeMax: 150,
    providers: ["8", "9"],
    monetization: "flatrate",
    sort: "rating",
    order: "desc",
  });
  const query = new URLSearchParams(buildDiscoverQuery("movie", toTmdbFilters(model, "movie", 2)));

  assert.equal(query.get("page"), "2");
  assert.equal(query.get("sort_by"), "vote_average.desc");
  assert.equal(query.get("with_genres"), "28,12");
  assert.equal(query.get("without_genres"), "27");
  assert.equal(query.get("with_origin_country"), "KR");
  assert.equal(query.get("with_original_language"), "ko");
  assert.equal(query.get("vote_average.gte"), "7");
  assert.equal(query.get("vote_average.lte"), "9");
  assert.equal(query.get("vote_count.gte"), "300");
  assert.equal(query.get("with_runtime.gte"), "90");
  assert.equal(query.get("with_runtime.lte"), "150");
  assert.equal(query.get("primary_release_date.gte"), "2020-01-01");
  assert.equal(query.get("primary_release_date.lte"), "2024-12-31");
  assert.equal(query.get("with_watch_providers"), "8|9");
  assert.equal(query.get("watch_region"), "US");
});

test("released-only caps the release date at today", () => {
  // The app compares against the user's local day, so the test must too.
  const now = new Date();
  const today = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-${String(now.getDate()).padStart(2, "0")}`;
  const query = new URLSearchParams(
    buildDiscoverQuery("tv", toTmdbFilters(createModel(), "tv", 1)),
  );
  assert.equal(query.get("first_air_date.lte"), today);

  const open = new URLSearchParams(
    buildDiscoverQuery("tv", toTmdbFilters(createModel({ releasedOnly: false }), "tv", 1)),
  );
  assert.equal(open.get("first_air_date.lte"), null);
});

test("maps the model onto MDBList catalog parameters", () => {
  const model = createModel({
    backend: "mdblist",
    genresInclude: ["action", "thriller"],
    genreMatch: "all",
    country: "US",
    language: "en",
    scoreMin: 70,
    scoreMax: 95,
    releaseFrom: "2019",
    runtimeMin: 80,
    sort: "rating",
    order: "asc",
    releasedOnly: false,
  });
  const params = toMdblistParams(model, "tv", { limit: 40, cursor: "abc" });

  assert.equal(params.type, "show");
  assert.equal(params.genre, "action,thriller");
  assert.equal(params.genreMode, "and");
  assert.equal(params.country, "us");
  assert.equal(params.language, "en");
  assert.equal(params.scoreMin, 70);
  assert.equal(params.scoreMax, 95);
  assert.equal(params.releasedFrom, "2019-01-01");
  assert.equal(params.releasedTo, undefined);
  assert.equal(params.runtimeMin, 80);
  assert.equal(params.sort, "imdbrating");
  assert.equal(params.sortOrder, "asc");
  assert.equal(params.cursor, "abc");
  assert.equal(toFullDate("2020"), "2020-01-01");
  assert.equal(toFullDate("2020", true), "2020-12-31");
});

test("switching backend drops what the other side cannot express", () => {
  const tmdb = createModel({
    genresInclude: ["28"],
    ratingMin: 7.5,
    votesMin: 200,
    providers: ["8"],
    network: "213",
    includeAdult: true,
  });
  const mdblist = switchBackend(tmdb, "mdblist");
  assert.equal(mdblist.backend, "mdblist");
  assert.deepEqual(mdblist.genresInclude, []);
  assert.deepEqual(mdblist.providers, []);
  assert.equal(mdblist.network, "");
  assert.equal(mdblist.includeAdult, false);
  // Rating and votes survive the switch: the catalog payload carries the
  // ratings, so the same intent is applied locally.
  assert.equal(mdblist.ratingMin, 7.5);
  assert.equal(mdblist.votesMin, 200);
  assert.equal(mdblist.scoreMin, "");

  const back = switchBackend(mdblist, "tmdb");
  assert.equal(back.scoreMin, "");
  assert.equal(back.ratingMin, 7.5);
  assert.equal(supportsFilter("mdblist", "votes"), true);
  assert.equal(supportsFilter("mdblist", "rating"), true);
  assert.equal(supportsFilter("tmdb", "network", "movie"), false);
  assert.equal(supportsFilter("tmdb", "network", "tv"), true);
});

test("sorts fall back to popularity when a backend cannot express them", () => {
  assert.equal(sortOptionsFor("tmdb", "movie").some((o) => o.key === "score"), false);
  assert.equal(sortOptionsFor("mdblist", "movie").some((o) => o.key === "revenue"), false);
  const model = createModel({ backend: "tmdb", sort: "score" });
  const query = new URLSearchParams(buildDiscoverQuery("movie", toTmdbFilters(model, "movie")));
  assert.equal(query.get("sort_by"), "popularity.desc");
});

test("home row filters convert into the model", () => {
  const model = fromTmdbFilters({
    originCountry: "KR",
    originalLanguage: "ko",
    withGenres: "18",
    withoutGenres: "10764,10767",
    sortBy: "vote_average.desc",
    voteAverageGte: 7,
    voteCountGte: 100,
  });
  assert.equal(model.backend, "tmdb");
  assert.equal(model.sort, "rating");
  assert.deepEqual(model.genresInclude, ["18"]);
  assert.deepEqual(model.genresExclude, ["10764", "10767"]);
  assert.equal(model.country, "KR");
  assert.equal(model.ratingMin, 7);
  assert.equal(model.votesMin, 100);
  assert.equal(model.releasedOnly, true);
});

test("quick picks only carry values the active backend understands", () => {
  for (const backend of ["tmdb", "mdblist"]) {
    for (const mediaType of ["movie", "tv"]) {
      for (const preset of getPresets(backend, mediaType)) {
        const model = applyPreset(createModel({ backend }), preset, mediaType);
        assert.equal(model.backend, backend);
        if (backend === "mdblist") {
          assert.equal(model.votesMin, "", `${preset.id} leaks votesMin`);
          assert.deepEqual(model.providers, [], `${preset.id} leaks providers`);
          assert.equal(model.ratingMin, "", `${preset.id} leaks ratingMin`);
        } else {
          assert.equal(model.scoreMin, "", `${preset.id} leaks scoreMin`);
        }
        assert.ok(
          sortOptionsFor(backend, mediaType).some((o) => o.key === model.sort),
          `${preset.id} uses an unsupported sort`,
        );
      }
    }
  }
});

test("catalog parameters never send defaults or a daily release boundary", () => {
  // Every distinct combination costs one of the plan's catalog queries, so a
  // query that only differs by "today" would burn a new slot every day.
  const params = toMdblistParams(createModel({ backend: "mdblist" }), "movie");
  assert.equal(params.genreMode, undefined);
  assert.equal(params.sortOrder, undefined);
  assert.equal(params.releasedFrom, undefined);
  assert.equal(params.limit, 100);
  // "Released only" is bounded by the end of the year, which is stable.
  const year = String(new Date().getFullYear());
  assert.equal(params.releasedTo, `${year}-12-31`);

  const unreleased = toMdblistParams(
    createModel({ backend: "mdblist", releasedOnly: false }),
    "movie",
  );
  assert.equal(unreleased.releasedTo, undefined);

  const explicit = toMdblistParams(
    createModel({ backend: "mdblist", releaseTo: "2021", genreMatch: "all", order: "asc" }),
    "movie",
  );
  assert.equal(explicit.releasedTo, "2021-12-31");
  assert.equal(explicit.genreMode, "and");
  assert.equal(explicit.sortOrder, "asc");
});

test("catalog entries keep the ratings the payload carries", () => {
  const entries = catalogEntries(
    {
      movies: [
        {
          ids: { tmdbid: 27205, imdbid: "tt1375666" },
          title: "Inception",
          year: 2010,
          score: 78,
          ratings: [
            { source: "imdb", value: 8.8, votes: 2400000 },
            { source: "tomatoes", value: 87, votes: 300 },
          ],
        },
      ],
    },
    "movie",
  );
  assert.equal(entries.length, 1);
  assert.deepEqual(entries[0].ratings, [
    { source: "imdb", value: 8.8, votes: 2400000 },
    { source: "tomatoes", value: 87, votes: 300 },
  ]);
});

test("catalog entries without ratings stay null", () => {
  const entries = catalogEntries({ movies: [{ ids: { tmdbid: 1 }, title: "X" }] }, "movie");
  assert.equal(entries[0].ratings, null);
});

test("catalog entries become hydratable list entries", () => {
  const entries = catalogEntries(
    {
      movies: [
        { title: "A", year: 2008, score: 0, ids: { tmdbid: 155, imdbid: "tt0468569" } },
        { title: "B", year: 1999, ids: { imdbid: "tt0123456" } },
        { title: "broken", ids: {} },
      ],
    },
    "movie",
  );
  assert.equal(entries.length, 2);
  assert.equal(entries[0].id, 155);
  assert.equal(entries[0].imdb_id, "tt0468569");
  assert.equal(entries[0].mediatype, "movie");
  assert.equal(entries[0].release_year, 2008);
  // A score of zero is a value, not a missing field.
  assert.equal(entries[0].score, 0);
  // An IMDb id alone is enough to be resolved against TMDB.
  assert.equal(entries[1].id, null);
  assert.equal(entries[1].ids.imdb, "tt0123456");
});

test("list view exposes the filters the payload can answer", () => {
  assert.deepEqual(LIST_FILTER_KEYS, [
    "genre",
    "releaseDate",
    "rating",
    "votes",
    "score",
    "releaseStatus",
  ]);
  assert.deepEqual(SEARCH_FILTER_KEYS, [
    "genre",
    "releaseDate",
    "rating",
    "votes",
    "releaseStatus",
  ]);
  assert.deepEqual(toListSort(createModel({ sort: "imdbrating" })), {
    sort: "imdbrating",
    order: "desc",
    client: "imdbrating",
  });
  assert.deepEqual(toListSort(createModel({ sort: "rank", order: "asc" })), {
    sort: "rank",
    order: "asc",
    client: "rank",
  });
  // an unknown key falls back to the list order instead of breaking the view
  assert.equal(toListSort(createModel({ sort: "nonsense" })).client, "rank");
});

test("a keyless list only offers sorts that need no ratings", () => {
  const all = listSortOptions();
  const client = listSortOptions({ clientOnly: true });
  assert.ok(all.length > client.length);
  assert.ok(all.some((option) => option.key === "imdbrating"));
  assert.ok(!client.some((option) => option.key === "imdbrating"));
  assert.ok(!client.some((option) => option.key === "score"));
  assert.ok(!client.some((option) => option.key === "added"));
  for (const key of ["rank", "release", "title", "random"]) {
    assert.ok(client.some((option) => option.key === key), key);
  }
});

test("shelves always fill two complete rows", () => {
  for (const width of [360, 720, 1024, 1440, 1920, 2560, 3840]) {
    const { columns, cardWidth } = measureColumns(width);
    assert.ok(columns >= 2 && columns <= 10, `columns ${columns} at ${width}`);
    assert.ok(cardWidth >= 140, `card ${cardWidth} at ${width}`);
    assert.ok(cardWidth <= 215, `card ${cardWidth} at ${width}`);
    const capacity = shelfCapacity(width);
    assert.equal(capacity.count, columns * 2);
  }
  // a shelf never renders an orphan: count is a multiple of the row length
  const { columns, count } = shelfCapacity(1280);
  assert.equal(count % columns, 0);
});

test("list references are parsed from URLs, pairs and ids", () => {
  assert.deepEqual(parseListReference("https://mdblist.com/lists/garycrawfordgc/latest-tv-shows"), {
    username: "garycrawfordgc",
    slug: "latest-tv-shows",
  });
  assert.deepEqual(parseListReference("mdblist.com/lists/user/slug/json"), {
    username: "user",
    slug: "slug",
  });
  assert.deepEqual(parseListReference("user/slug"), { username: "user", slug: "slug" });
  assert.deepEqual(parseListReference("1234"), { listId: 1234 });
  assert.equal(parseListReference("not a list"), null);
  assert.equal(parseListReference(""), null);
});

test("IMDb sorts are offered for TMDB only when the ratings store is available", () => {
  const withRatings = sortOptionsFor("tmdb", "movie", { clientSorts: true });
  const without = sortOptionsFor("tmdb", "movie", { clientSorts: false });
  assert.ok(withRatings.some((option) => option.key === "imdbRating"));
  assert.ok(withRatings.some((option) => option.key === "imdbVotes"));
  assert.ok(!without.some((option) => option.key === "imdbRating"));

  // The MDBList backend already sorts by IMDb server-side.
  const mdblist = sortOptionsFor("mdblist", "movie", { clientSorts: true });
  assert.ok(!mdblist.some((option) => option.key === "imdbRating"));
});

test("a client-only sort maps to its mediaSort field, others to null", () => {
  assert.equal(clientSortFieldOf("imdbRating"), "imdb");
  assert.equal(clientSortFieldOf("imdbVotes"), "imdbVotes");
  assert.equal(clientSortFieldOf("popularity"), null);
  assert.equal(clientSortFieldOf("nope"), null);
});

test("a client-only sort still resolves to a usable TMDB server sort", () => {
  const resolved = resolveSort({ backend: "tmdb", sort: "imdbRating", order: "desc" }, "movie");
  assert.equal(resolved.sortBy, "popularity.desc");
});
