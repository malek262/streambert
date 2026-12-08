import assert from "node:assert/strict";
import test from "node:test";
import {
  entryMatches,
  pickSearchResult,
  titlesComparable,
  titlesMatch,
} from "../src/utils/titleMatch.mjs";
import {
  availableSorts,
  canSortClient,
  sortItems,
  sortValueOf,
} from "../src/utils/mediaSort.mjs";

test("titles in different scripts are not comparable", () => {
  assert.equal(titlesComparable("The Institute", "The Institute"), true);
  assert.equal(titlesComparable("The Institute", "المعهد"), false);
  assert.equal(titlesComparable("The Institute", "더 institute"), false);
  assert.equal(titlesComparable("", "x"), false);
});

test("an entry is accepted when the titles cannot be compared", () => {
  // Arabic metadata language, English title from MDBList, Korean original title:
  // only the id and the year can be checked, and they agree.
  const details = {
    title: "المعهد",
    original_title: "더 파일럿",
    release_date: "2025-07-13",
  };
  assert.equal(
    entryMatches({ title: "The Institute", release_year: 2025 }, details),
    true,
  );
  // a real mismatch in the same script is still rejected
  assert.equal(
    entryMatches(
      { title: "The Institute", release_year: 2025 },
      { title: "The Bear", original_title: "The Bear", release_date: "2022-06-23" },
    ),
    false,
  );
  // a year that is off by more than one is rejected regardless of language
  assert.equal(
    entryMatches(
      { title: "The Institute", release_year: 2025 },
      { title: "المعهد", original_title: "더 파일럿", release_date: "2019-01-01" },
    ),
    false,
  );
  // no title on the entry: the id decides
  assert.equal(entryMatches({ release_year: 2025 }, details), true);
});

test("search fallback prefers a comparable title, then the year", () => {
  const results = [
    { id: 1, title: "Something else", original_title: "Something else", release_date: "2025-01-01" },
    { id: 2, title: "The Institute", original_title: "The Institute", release_date: "2010-01-01" },
    { id: 3, title: "The Institute", original_title: "The Institute", release_date: "2025-02-01" },
  ];
  assert.equal(pickSearchResult(results, "The Institute", 2025)?.id, 3);
  // nothing matches at all
  assert.equal(pickSearchResult([{ id: 9, title: "Nope", release_date: "1999-01-01" }], "The Institute", 2025), null);
});

test("a matching year alone never resolves a search to another title", () => {
  // Same year, different title: this is how a search turns into the wrong movie.
  assert.equal(
    pickSearchResult(
      [{ id: 5, title: "Some Other Film", release_date: "2025-01-01" }],
      "The Institute",
      2025,
    ),
    null,
  );
  // Comparable titles exist but none matches.
  assert.equal(
    pickSearchResult(
      [
        { id: 6, title: "Night Watch", original_title: "Night Watch", release_date: "2025-01-01" },
        { id: 7, title: "Day Watch", original_title: "Day Watch", release_date: "2025-01-01" },
      ],
      "The Institute",
      2025,
    ),
    null,
  );
});

test("titles in different scripts cannot be compared, so the top hit with the year wins", () => {
  const results = [
    { id: 8, title: "The Institute", original_title: "The Institute", release_date: "2025-01-01" },
    { id: 9, title: "Something else", original_title: "Something else", release_date: "2025-01-01" },
  ];
  // The query was Arabic and TMDB answers with Latin titles: nothing can be
  // compared, so only the first hit counts, and only with a matching year.
  assert.equal(pickSearchResult(results, "المعهد", 2025)?.id, 8);
  assert.equal(
    pickSearchResult(
      [{ id: 10, title: "The Institute", release_date: "1990-01-01" }],
      "المعهد",
      2025,
    ),
    null,
  );
  assert.equal(pickSearchResult(results, "", 2025), null);
});

test("client sorting is stable and keeps items without a value at the end", () => {
  const items = [
    { id: 1, vote_average: 7, _ratings: null },
    { id: 2, vote_average: null, _ratings: null },
    { id: 3, vote_average: 9, _ratings: null },
    { id: 4, vote_average: 7, _ratings: null },
  ];
  assert.deepEqual(
    sortItems(items, "tmdbRating", "desc").map((item) => item.id),
    [3, 1, 4, 2],
  );
  assert.deepEqual(
    sortItems(items, "tmdbRating", "asc").map((item) => item.id),
    [1, 4, 3, 2],
  );
  // rank keeps the original order
  assert.deepEqual(
    sortItems(items, "rank", "desc").map((item) => item.id),
    [1, 2, 3, 4],
  );
});

test("client sorting reads IMDb and MDBList data from list entries", () => {
  const items = [
    { id: 1, _ratings: { imdb: { value: 6.5, votes: 100 } } },
    { id: 2, _ratings: { imdb: { value: 8.4, votes: 900 } } },
    { id: 3, _ratings: { imdb: { value: null, votes: null } } },
  ];
  assert.deepEqual(
    sortItems(items, "imdb", "desc").map((item) => item.id),
    [2, 1, 3],
  );
  assert.deepEqual(
    sortItems(items, "imdbVotes", "desc").map((item) => item.id),
    [2, 1, 3],
  );
  assert.equal(canSortClient("imdb"), true);
  assert.equal(canSortClient("imdbpopular"), false);
});

test("titles are compared on words, not on shared bigrams", () => {
  assert.equal(titlesMatch("The Institute", "the institute"), true);
  assert.equal(titlesMatch("The Institute", "Institute"), true);
  assert.equal(titlesMatch("The Institute", "The Bear"), false);
});

test("only sorts with data behind them are offered", () => {
  const items = [
    {
      id: 1,
      _mdblist: {
        rank: 1,
        title: "One",
        release_year: 2024,
        ratings: [{ source: "imdb", value: 7.4 }],
      },
    },
    { id: 2, _mdblist: { rank: 2, title: "Two", release_year: 2023, ratings: [] } },
  ];
  const keys = ["rank", "imdbrating", "imdbvotes", "runtime", "budget", "title", "random"];
  const usable = availableSorts(items, keys);
  assert.ok(usable.includes("rank"));
  assert.ok(usable.includes("imdbrating"));
  assert.ok(usable.includes("title"));
  assert.ok(usable.includes("random"));
  // no entry carries votes, a runtime or a budget, so those sorts would be no-ops
  assert.ok(!usable.includes("imdbvotes"));
  assert.ok(!usable.includes("runtime"));
  assert.ok(!usable.includes("budget"));
});

test("sorting a list reads the payload, not the TMDB shape", () => {
  const items = [
    { id: 1, _mdblist: { rank: 1, title: "B", ratings: [{ source: "imdb", value: 6 }] } },
    { id: 2, _mdblist: { rank: 2, title: "A", ratings: [{ source: "imdb", value: 9 }] } },
  ];
  assert.deepEqual(
    sortItems(items, "imdbrating", "desc").map((item) => item.id),
    [2, 1],
  );
  assert.deepEqual(
    sortItems(items, "title", "asc").map((item) => item.id),
    [2, 1],
  );
  // rank keeps the order the list came in
  assert.deepEqual(
    sortItems(items, "rank", "desc").map((item) => item.id),
    [1, 2],
  );
  assert.equal(sortValueOf(items[0], "imdbrating"), 6);
});

// ── rating sorts need a votes floor ──────────────────────────────────────────
import {
  RATING_SORT_MIN_VOTES,
  sortItems as sortWithFloor,
  votesOf,
} from "../src/utils/mediaSort.mjs";

const rated = (id, value, votes) => ({
  id,
  _ratings: { imdb: { value, votes } },
});

test("a rating from too few votes never tops a rating sort", () => {
  const items = [
    rated(1, 9.9, 1),
    rated(2, 9.0, 250000),
    rated(3, 8.5, 900),
  ];
  const sorted = sortWithFloor(items, "imdb", "desc", {
    minVotes: RATING_SORT_MIN_VOTES,
  });
  assert.deepEqual(sorted.map((item) => item.id), [2, 3, 1]);
});

test("the floor only applies to rating sorts", () => {
  const items = [
    { id: 1, popularity: 10, vote_count: 1 },
    { id: 2, popularity: 20, vote_count: 5000 },
  ];
  const sorted = sortWithFloor(items, "popularity", "desc", {
    minVotes: RATING_SORT_MIN_VOTES,
  });
  assert.deepEqual(sorted.map((item) => item.id), [2, 1]);
});

test("without a floor the order is the raw rating order", () => {
  const items = [rated(1, 9.9, 1), rated(2, 9.0, 250000)];
  assert.deepEqual(
    sortWithFloor(items, "imdb", "desc").map((item) => item.id),
    [1, 2],
  );
});

test("votes come from IMDb first, TMDB as the fallback", () => {
  assert.equal(votesOf({ _ratings: { imdb: { votes: 12 } }, vote_count: 99 }), 12);
  assert.equal(votesOf({ vote_count: 99 }), 99);
  assert.equal(votesOf({}), null);
});
