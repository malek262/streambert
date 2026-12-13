import assert from "node:assert/strict";
import test from "node:test";
import {
  buildContinueRows,
  nextUnwatchedEpisode,
  watchStateOfTitle,
  watchedEpisodesOf,
} from "../src/utils/continueWatching.mjs";

const seasons = [
  { season_number: 1, episode_count: 3 },
  { season_number: 2, episode_count: 2 },
];
const counts = { tv_45: seasons };

test("a whole-series mark suppresses stale episode resumes without destroying progress", () => {
  const history = [{ id: 45, media_type: "tv", season: 1, episode: 2 }];
  const progress = { tv_45_s1e2: 38 };
  assert.deepEqual(buildContinueRows({ history, progress, watched: { tv_45: true } }), []);
  assert.equal(buildContinueRows({ history, progress })[0]._kind, "resume");
});

const row = (season, episode, watchedAt = 1) => ({
  id: 45,
  media_type: "tv",
  title: "Show",
  season,
  episode,
  watchedAt,
});

test("watched episodes are parsed per show", () => {
  const watched = { tv_45_s1e1: true, tv_45_s2e2: true, tv_99_s1e1: true, movie_1: true };
  assert.deepEqual(watchedEpisodesOf("tv_45", watched), [
    { season: 1, episode: 1 },
    { season: 2, episode: 2 },
  ]);
});

test("a movie is completed only with its flag", () => {
  assert.equal(watchStateOfTitle("movie_1", {}), "none");
  assert.equal(watchStateOfTitle("movie_1", { movie_1: true }), "completed");
});

test("a show with every episode watched is completed", () => {
  const watched = {
    tv_45_s1e1: true,
    tv_45_s1e2: true,
    tv_45_s1e3: true,
    tv_45_s2e1: true,
    tv_45_s2e2: true,
  };
  assert.equal(watchStateOfTitle("tv_45", watched, seasons), "completed");
});

test("a show with a gap is still watching", () => {
  const watched = { tv_45_s1e1: true, tv_45_s1e2: true };
  assert.equal(watchStateOfTitle("tv_45", watched, seasons), "watching");
});

test("a title-level flag marks the whole show completed", () => {
  assert.equal(watchStateOfTitle("tv_45", { tv_45: true }, seasons), "completed");
});

test("unknown season counts never claim completion", () => {
  assert.equal(watchStateOfTitle("tv_45", { tv_45_s1e1: true }, null), "watching");
});

test("next unwatched episode follows the furthest watched one", () => {
  assert.deepEqual(nextUnwatchedEpisode("tv_45", { tv_45_s1e1: true }, seasons), {
    season: 1,
    episode: 2,
  });
  // Skips ahead past episodes that are already watched.
  assert.deepEqual(
    nextUnwatchedEpisode(
      "tv_45",
      { tv_45_s1e1: true, tv_45_s1e2: true, tv_45_s1e3: true },
      seasons,
    ),
    { season: 2, episode: 1 },
  );
  assert.equal(nextUnwatchedEpisode("tv_45", {}, seasons), null);
});

test("a resume row is kept even when a newer entry has no progress", () => {
  const rows = buildContinueRows({
    history: [row(1, 3, 300), row(1, 2, 200)],
    progress: { tv_45_s1e2: 40 },
    watched: {},
    seasonCounts: counts,
  });
  assert.equal(rows.length, 1);
  assert.equal(rows[0]._kind, "resume");
  assert.equal(rows[0]._pk, "tv_45_s1e2");
});

test("a finished episode advances to the next one", () => {
  const rows = buildContinueRows({
    history: [row(1, 1, 100)],
    progress: { tv_45_s1e1: 100 },
    watched: { tv_45_s1e1: true },
    seasonCounts: counts,
  });
  assert.equal(rows.length, 1);
  assert.equal(rows[0]._kind, "next");
  assert.deepEqual(rows[0]._next, { season: 1, episode: 2 });
  assert.equal(rows[0]._pk, "tv_45_s1e2");
});

test("a fully watched series never shows Next Up", () => {
  const watched = {
    tv_45_s1e1: true,
    tv_45_s1e2: true,
    tv_45_s1e3: true,
    tv_45_s2e1: true,
    tv_45_s2e2: true,
  };
  const rows = buildContinueRows({
    history: [row(2, 2, 500), row(1, 1, 100)],
    progress: {},
    watched,
    seasonCounts: counts,
  });
  assert.equal(rows.length, 0);
});

test("a series marked watched at title level never shows Next Up", () => {
  const rows = buildContinueRows({
    history: [row(1, 1, 100)],
    progress: {},
    watched: { tv_45: true },
    seasonCounts: counts,
  });
  assert.equal(rows.length, 0);
});

test("a series without season counts is not guessed at", () => {
  const rows = buildContinueRows({
    history: [row(1, 1, 100)],
    progress: {},
    watched: { tv_45_s1e1: true },
    seasonCounts: {},
  });
  assert.equal(rows.length, 0);
});

test("dismissed titles and watched movies stay out", () => {
  const rows = buildContinueRows({
    history: [
      { id: 7, media_type: "movie", title: "Film", watchedAt: 10 },
      { id: 8, media_type: "movie", title: "Done", watchedAt: 20 },
    ],
    progress: { movie_7: 30, movie_8: 50 },
    watched: { movie_8: true },
    dismissed: {},
    seasonCounts: {},
  });
  assert.deepEqual(rows.map((entry) => entry._pk), ["movie_7"]);

  const dismissed = buildContinueRows({
    history: [{ id: 7, media_type: "movie", title: "Film", watchedAt: 10 }],
    progress: { movie_7: 30 },
    watched: {},
    dismissed: { movie_7: 1 },
    seasonCounts: {},
  });
  assert.equal(dismissed.length, 0);
});

test("an episode that reached the end counts as watched even without a flag", () => {
  const rows = buildContinueRows({
    history: [row(1, 1, 100), row(1, 2, 200)],
    progress: { tv_45_s1e1: 100, tv_45_s1e2: 100 },
    watched: {},
    seasonCounts: counts,
  });
  assert.equal(rows.length, 1);
  assert.equal(rows[0]._kind, "next");
  assert.deepEqual(rows[0]._next, { season: 1, episode: 3 });
  assert.equal(watchStateOfTitle("tv_45", {}, seasons, { tv_45_s1e1: 100 }), "watching");
});

test("a movie that reached the end is completed", () => {
  assert.equal(
    watchStateOfTitle("movie_7", {}, null, { movie_7: 99 }),
    "completed",
  );
});
