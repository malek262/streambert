import test from "node:test";
import assert from "node:assert/strict";
import {
  groupWatched,
  parseWatchedKey,
} from "../src/utils/watchedGroup.mjs";

test("watched keys are parsed into type, id and episode", () => {
  assert.deepEqual(parseWatchedKey("movie_123"), {
    media_type: "movie",
    id: 123,
    season: null,
    episode: null,
  });
  assert.deepEqual(parseWatchedKey("tv_45_s2e7"), {
    media_type: "tv",
    id: 45,
    season: 2,
    episode: 7,
  });
  assert.equal(parseWatchedKey("nonsense"), null);
  assert.equal(parseWatchedKey(""), null);
});

test("a whole-series mark does not count as a fictional episode", () => {
  const [group] = groupWatched({tv_45: true, tv_45_s1e2: true});
  assert.equal(group.episodeCount, 1);
});

test("a series folds its watched episodes into one title", () => {
  const watched = { tv_45_s1e1: true, tv_45_s1e2: true, tv_45_s2e1: true, movie_7: true };
  const records = {
    tv_45_s2e1: {
      id: 45,
      media_type: "tv",
      title: "Show",
      poster_path: "/show.jpg",
      season: 2,
      episode: 1,
      episodeName: "Two",
      watchedAt: 300,
    },
  };
  const groups = groupWatched(watched, records, []);
  assert.equal(groups.length, 2);
  const show = groups.find((group) => group.key === "tv_45");
  assert.equal(show.episodeCount, 3);
  assert.equal(show.title, "Show");
  assert.equal(show.poster_path, "/show.jpg");
  assert.equal(show.watchedAt, 300);
  assert.equal(show.lastSeason, 2);
  assert.equal(show.lastEpisode, 1);
  assert.equal(show.lastEpisodeName, "Two");
  assert.deepEqual(show.keys.sort(), ["tv_45_s1e1", "tv_45_s1e2", "tv_45_s2e1"]);
  // The movie has no record and no history row, so its metadata is missing.
  const movie = groups.find((group) => group.key === "movie_7");
  assert.equal(movie.needsMeta, true);
  assert.equal(movie.title, "");
});

test("history rows fill in what records do not carry", () => {
  const watched = { movie_9: true };
  const history = [
    {
      id: 9,
      media_type: "movie",
      title: "Arrival",
      poster_path: "/arrival.jpg",
      watchedAt: 500,
      year: "2016",
    },
  ];
  const [group] = groupWatched(watched, {}, history);
  assert.equal(group.title, "Arrival");
  assert.equal(group.poster_path, "/arrival.jpg");
  assert.equal(group.year, "2016");
  assert.equal(group.watchedAt, 500);
  assert.equal(group.needsMeta, false);
});

test("groups are ordered by the most recent mark, flags that are off are ignored", () => {
  const watched = { movie_1: true, movie_2: false, tv_3_s1e1: true };
  const records = {
    movie_1: { id: 1, media_type: "movie", title: "One", watchedAt: 100 },
    tv_3_s1e1: { id: 3, media_type: "tv", title: "Three", watchedAt: 200 },
  };
  const groups = groupWatched(watched, records, []);
  assert.deepEqual(groups.map((group) => group.key), ["tv_3", "movie_1"]);
});

test("nothing watched yields nothing", () => {
  assert.deepEqual(groupWatched({}, {}, []), []);
  assert.deepEqual(groupWatched(undefined, undefined, undefined), []);
});
