import assert from "node:assert/strict";
import test from "node:test";
import {
  entryMatches,
  pickSearchResult,
  titlesComparable,
  titlesMatch,
} from "../src/utils/titleMatch.mjs";
import { canSortClient, sortItems } from "../src/utils/mediaSort.mjs";
import { tmdbPathFromUrl } from "../src/utils/imagePath.mjs";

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

test("MDBList image URLs become TMDB paths", () => {
  assert.equal(
    tmdbPathFromUrl("https://image.tmdb.org/t/p/original/lxM6kqilAdpdhqUl2biYp5frUxE.jpg"),
    "/lxM6kqilAdpdhqUl2biYp5frUxE.jpg",
  );
  assert.equal(
    tmdbPathFromUrl("https://image.tmdb.org/t/p/w1920_and_h800_multi_faces/3nYlM34QhzdtAvWRV5bN4nLtnTc.jpg"),
    "/3nYlM34QhzdtAvWRV5bN4nLtnTc.jpg",
  );
  assert.equal(tmdbPathFromUrl("https://example.com/poster.jpg"), null);
  assert.equal(tmdbPathFromUrl(null), null);
});
