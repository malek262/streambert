import assert from "node:assert/strict";
import test from "node:test";
import {
  buildTasteProfile,
  diversify,
  engagementOf,
  genreIdsOf,
  genreSimilarity,
  rankRecommendations,
  recencyWeight,
  scoreCandidate,
} from "../src/utils/recommendation.mjs";

const now = Date.UTC(2026, 0, 1);
const days = (n) => now - n * 24 * 60 * 60 * 1000;

const history = [
  {
    id: 1,
    media_type: "movie",
    title: "Sci-Fi One",
    at: days(1),
    genres: [{ id: 878, name: "Science Fiction" }],
    release_date: "2021-05-01",
    original_language: "en",
    watched: true,
    key: "movie_1",
  },
  {
    id: 2,
    media_type: "movie",
    title: "Sci-Fi Two",
    at: days(3),
    genres: [{ id: 878 }, { id: 28 }],
    release_date: "2019-01-01",
    original_language: "en",
    watched: false,
    key: "movie_2",
  },
  {
    id: 3,
    media_type: "tv",
    title: "Old Drama",
    at: days(400),
    genres: [{ id: 18 }],
    first_air_date: "2005-01-01",
    original_language: "de",
    watched: false,
    key: "tv_3",
  },
];

test("genre ids come from either shape", () => {
  assert.deepEqual(genreIdsOf({ genres: [{ id: 1 }, { id: 2 }] }), [1, 2]);
  assert.deepEqual(genreIdsOf({ genre_ids: [3, 3, 4] }), [3, 4]);
  assert.deepEqual(genreIdsOf({}), []);
});

test("engagement rises with progress and is maximal when watched", () => {
  assert.equal(engagementOf({ key: "movie_1", watched: true }, {}), 1);
  assert.equal(engagementOf({ key: "movie_1" }, { movie_1: 0 }), 0.35);
  assert.equal(engagementOf({ key: "movie_1" }, { movie_1: 100 }), 1);
});

test("recency halves after one half life", () => {
  assert.equal(recencyWeight(now, { now, halfLifeDays: 45 }), 1);
  assert.ok(Math.abs(recencyWeight(days(45), { now, halfLifeDays: 45 }) - 0.5) < 1e-9);
});

test("the profile weights recent and finished titles more", () => {
  const profile = buildTasteProfile(history, { now });
  assert.ok(profile.genres.get(878) > profile.genres.get(18));
  assert.ok(profile.decades.has("2020s"));
  assert.equal(profile.titleKeys.size, 3);
  assert.ok(profile.normalized.genres.get(878) === 1);
});

test("candidates matching the taste profile score higher", () => {
  const profile = buildTasteProfile(history, { now });
  const match = scoreCandidate(
    { id: 10, genre_ids: [878], vote_average: 8, popularity: 500, release_date: "2022-01-01" },
    profile,
  );
  const miss = scoreCandidate(
    { id: 11, genre_ids: [27], vote_average: 8, popularity: 500, release_date: "2022-01-01" },
    profile,
  );
  assert.ok(match.score > miss.score);
  assert.ok(match.affinity > miss.affinity);
});

test("similarity is a genre jaccard", () => {
  assert.equal(genreSimilarity({ genre_ids: [1, 2] }, { genre_ids: [1, 2] }), 1);
  assert.equal(genreSimilarity({ genre_ids: [1] }, { genre_ids: [2] }), 0);
  assert.equal(genreSimilarity({ genre_ids: [1, 2] }, { genre_ids: [2, 3] }), 1 / 3);
});

test("diversify interleaves genres instead of returning a block", () => {
  const scored = [
    { item: { id: 1, genre_ids: [28] }, score: 0.9 },
    { item: { id: 2, genre_ids: [28] }, score: 0.89 },
    { item: { id: 3, genre_ids: [28] }, score: 0.88 },
    { item: { id: 4, genre_ids: [18] }, score: 0.5 },
  ];
  const picked = diversify(scored, { limit: 3, lambda: 0.5 });
  assert.equal(picked.length, 3);
  assert.ok(
    picked.some((entry) => entry.item.id === 4),
    "a different genre is pulled in despite the lower score",
  );
});

test("ranking excludes seen titles and carries a reason", () => {
  const profile = buildTasteProfile(history, { now });
  const ranked = rankRecommendations({
    groups: [
      {
        seed: { id: 1, media_type: "movie", title: "Sci-Fi One", weight: 1 },
        items: [
          { id: 100, genre_ids: [878], vote_average: 8, popularity: 300 },
          { id: 2, genre_ids: [878], vote_average: 9, popularity: 900 },
        ],
      },
      {
        seed: { id: 3, media_type: "tv", title: "Old Drama", weight: 0.4 },
        items: [{ id: 200, genre_ids: [18], vote_average: 7, popularity: 100 }],
      },
    ],
    profile,
    excludeKeys: new Set(["movie_2"]),
    limit: 5,
  });

  assert.ok(!ranked.some((entry) => entry.item.id === 2), "history title is excluded");
  assert.equal(ranked.length, 2);
  assert.equal(ranked[0].reason.title, "Sci-Fi One");
  assert.equal(ranked[0].reason.key, "movie_1");
  assert.ok(ranked[0].score >= ranked[1].score);
});

test("a cold profile still returns items in seed order", () => {
  const ranked = rankRecommendations({
    groups: [
      {
        seed: { id: 9, media_type: "movie", title: "Seed" },
        items: [{ id: 1 }, { id: 2 }],
      },
    ],
    profile: buildTasteProfile([], { now }),
    limit: 2,
  });
  assert.deepEqual(ranked.map((entry) => entry.item.id), [1, 2]);
});
