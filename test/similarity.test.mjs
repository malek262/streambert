import assert from "node:assert/strict";
import test from "node:test";
import {
  buildSignature,
  discoverQueries,
  mergeSimilar,
  pickGenreIds,
  pickKeywordIds,
  pickPeopleIds,
  scoreCandidate,
} from "../src/utils/similarity.mjs";

const keywords = {
  results: [
    { id: 1, name: "time loop" },
    { id: 2, name: "heist" },
    { id: 3, name: "dream" },
  ],
};

const credits = {
  cast: [{ id: 10 }, { id: 11 }, { id: 12 }],
  crew: [
    { id: 20, job: "Writer" },
    { id: 21, job: "Director" },
    { id: 22, job: "Director" },
    { id: 23, job: "Creator" },
  ],
};

test("keyword ids are capped and de-duplicated", () => {
  assert.deepEqual(pickKeywordIds(keywords), [1, 2, 3]);
  assert.deepEqual(pickKeywordIds([{ id: 5 }, { id: 5 }, { id: 6 }], 2), [5, 6]);
  assert.deepEqual(pickKeywordIds(null), []);
  assert.deepEqual(pickKeywordIds({ results: "nope" }), []);
});

test("identity people come before the top-billed cast", () => {
  const { identity, cast } = pickPeopleIds(credits);
  assert.deepEqual(identity, [21, 22]);
  assert.deepEqual(cast, [10, 11]);
});

test("genre ids are read from both payload shapes", () => {
  assert.deepEqual(pickGenreIds({ genre_ids: [28, 12] }), [28, 12]);
  assert.deepEqual(pickGenreIds({ genres: [{ id: 18 }, { id: 80 }] }), [18, 80]);
  assert.deepEqual(pickGenreIds({}), []);
});

test("a signature carries keywords, people, genres and language", () => {
  const signature = buildSignature({
    keywords,
    credits,
    item: { genres: [{ id: 28 }], original_language: "EN" },
  });
  assert.deepEqual(signature.keywordIds, [1, 2, 3]);
  assert.deepEqual(signature.identityIds, [21, 22]);
  assert.deepEqual(signature.peopleIds, [21, 22, 10, 11]);
  assert.deepEqual(signature.genreIds, [28]);
  assert.equal(signature.language, "en");
});

test("keyword and people queries stay separate and only ask for released titles", () => {
  const signature = buildSignature({ keywords, credits, item: { genre_ids: [28] } });
  const queries = discoverQueries(signature);
  assert.deepEqual(queries.map((q) => q.source), ["keyword", "people"]);

  const [keyword, people] = queries;
  assert.equal(keyword.filters.withKeywords, "1|2|3");
  assert.equal(keyword.filters.withGenres, "28");
  assert.equal(keyword.filters.releasedOnly, true);
  assert.equal(people.filters.withPeople, "21|22");
  assert.equal(people.filters.withKeywords, undefined);
});

test("a title without keywords or crew falls back to a genre query", () => {
  const queries = discoverQueries(buildSignature({ item: { genre_ids: [18, 80] } }));
  assert.equal(queries.length, 1);
  assert.equal(queries[0].source, "genre");
  assert.equal(queries[0].filters.withGenres, "18|80");
});

test("no signature means no extra queries", () => {
  assert.deepEqual(discoverQueries(buildSignature({})), []);
});

test("a recommendation outranks a keyword hit of equal quality", () => {
  const item = { id: 1, vote_average: 7, vote_count: 1000, genre_ids: [28] };
  const recommended = scoreCandidate(item, { source: "recommendation", index: 0, size: 10 });
  const keyword = scoreCandidate(item, { source: "keyword", index: 0, size: 10 });
  assert.ok(recommended > keyword);
});

test("rank inside a source matters", () => {
  const item = { id: 1, vote_average: 7, vote_count: 1000 };
  const first = scoreCandidate(item, { source: "recommendation", index: 0, size: 20 });
  const last = scoreCandidate(item, { source: "recommendation", index: 19, size: 20 });
  assert.ok(first > last);
});

test("shared genres, language and quality lift a candidate", () => {
  const base = { id: 1, vote_average: 6, vote_count: 100 };
  const plain = scoreCandidate(base, { source: "keyword", index: 0, size: 1 });
  const richer = scoreCandidate(
    { ...base, vote_average: 8.5, vote_count: 20000, genre_ids: [28, 12], original_language: "en" },
    { source: "keyword", index: 0, size: 1, genreIds: [28, 12], language: "en" },
  );
  assert.ok(richer > plain);
});

test("merging keeps the best score, drops the source title and unreleased titles", () => {
  const merged = mergeSimilar(
    [
      {
        source: "recommendation",
        items: [
          { id: 1, vote_average: 7, vote_count: 500 },
          { id: 2, vote_average: 7, vote_count: 500 },
        ],
      },
      {
        source: "people",
        items: [
          { id: 2, vote_average: 7, vote_count: 500 },
          { id: 3, vote_average: 9, vote_count: 5000, first_air_date: "2099-01-01" },
          { id: 4, vote_average: 8, vote_count: 900 },
        ],
      },
    ],
    { ownId: 1, genreIds: [], language: "" },
  );

  assert.deepEqual(merged.map((item) => item.id), [2, 4]);
  // id 2 appears twice: the recommendation score wins and is kept once.
  assert.equal(merged[0]._similarSource, "recommendation");
  assert.ok(merged[0]._similarScore > merged[1]._similarScore);
});

test("merging tolerates empty and malformed groups", () => {
  assert.deepEqual(mergeSimilar([], {}), []);
  assert.deepEqual(mergeSimilar([{ source: "keyword", items: null }], {}), []);
  assert.deepEqual(mergeSimilar([{ source: "keyword", items: [{}, null] }], {}), []);
});
