import test from "node:test";
import assert from "node:assert/strict";
import {
  DOCUMENTARY_GENRE_ID,
  filterGroups,
  groupHistory,
  isDocumentary,
  mediaKeyFromProgressKey,
  mediaKeyOf,
  progressKeyOf,
  seasonProgress,
  seasonsOf,
} from "../src/utils/historyGroup.mjs";

const tv = (id, season, episode, watchedAt, extra = {}) => ({
  id,
  media_type: "tv",
  title: `Show ${id}`,
  poster_path: `/show${id}.jpg`,
  season,
  episode,
  episodeName: `Episode ${episode}`,
  watchedAt,
  ...extra,
});

const movie = (id, watchedAt, extra = {}) => ({
  id,
  media_type: "movie",
  title: `Movie ${id}`,
  poster_path: `/movie${id}.jpg`,
  watchedAt,
  ...extra,
});

test("progress and media keys match the app's storage format", () => {
  assert.equal(progressKeyOf(movie(7)), "movie_7");
  assert.equal(progressKeyOf(tv(7, 2, 5)), "tv_7_s2e5");
  assert.equal(progressKeyOf({ id: 7, media_type: "tv" }), "tv_7");
  assert.equal(mediaKeyOf(tv(7, 2, 5)), "tv_7");
  assert.equal(mediaKeyFromProgressKey("tv_7_s2e5"), "tv_7");
  assert.equal(mediaKeyFromProgressKey("movie_7"), "movie_7");
  assert.equal(mediaKeyFromProgressKey(""), "");
});

test("a series is folded into one group with seasons, newest first", () => {
  const { series, movies, all } = groupHistory([
    tv(1, 1, 2, 300),
    movie(9, 500),
    tv(1, 2, 1, 900),
    tv(1, 1, 1, 100),
  ]);

  assert.equal(all.length, 2);
  assert.equal(series.length, 1);
  assert.equal(movies.length, 1);

  const show = series[0];
  assert.equal(show.key, "tv_1");
  assert.equal(show.episodeCount, 3);
  assert.equal(show.lastWatchedAt, 900);
  assert.deepEqual(
    show.entries.map((e) => e.watchedAt),
    [900, 300, 100],
  );
  assert.deepEqual(
    show.seasons.map((s) => s.season),
    [2, 1],
  );
  assert.deepEqual(
    show.seasons[1].episodes.map((e) => e.episode),
    [1, 2],
  );
});

test("groups are ordered by the most recent watch", () => {
  const { all } = groupHistory([movie(1, 10), tv(2, 1, 1, 50), movie(3, 30)]);
  assert.deepEqual(
    all.map((g) => g.key),
    ["tv_2", "movie_3", "movie_1"],
  );
});

test("documentaries leave the movie and series buckets", () => {
  const { series, movies, documentaries } = groupHistory([
    movie(1, 10),
    movie(2, 20, { genres: [{ id: DOCUMENTARY_GENRE_ID, name: "Documentary" }] }),
    tv(3, 1, 1, 30, { genres: [{ id: 18, name: "Drama" }] }),
    tv(4, 1, 1, 40, { genres: [{ id: 18, name: "Drama" }, { id: 99, name: "Documentary" }] }),
    movie(5, 50, { genre_ids: [99] }),
    movie(6, 60, { genres: [{ id: 99, name: "وثائقي" }] }),
  ]);

  assert.deepEqual(series.map((g) => g.id), [3]);
  assert.deepEqual(movies.map((g) => g.id), [1]);
  assert.deepEqual(
    documentaries.map((g) => g.id),
    [6, 5, 4, 2],
  );
  assert.equal(isDocumentary({ genres: [{ id: 99, name: "Documentary" }] }), true);
  assert.equal(isDocumentary({ genres: [{ id: 28, name: "Action" }] }), false);
  assert.equal(isDocumentary(undefined), false);
});

test("a group takes the best metadata any of its rows carries", () => {
  const { series } = groupHistory([
    { id: 5, media_type: "tv", season: 1, episode: 1, watchedAt: 10 },
    tv(5, 1, 2, 20, { genres: [{ id: 18, name: "Drama" }], vote_average: 7.5, year: "2019" }),
  ]);
  const show = series[0];
  assert.equal(show.title, "Show 5");
  assert.equal(show.poster_path, "/show5.jpg");
  assert.equal(show.vote_average, 7.5);
  assert.equal(show.year, "2019");
  assert.deepEqual(show.genres, [{ id: 18, name: "Drama" }]);
});

test("rows without an id are ignored", () => {
  const { all } = groupHistory([null, undefined, {}, movie(1, 5)]);
  assert.equal(all.length, 1);
});

test("seasonsOf puts specials in season 0 and sorts episodes ascending", () => {
  const seasons = seasonsOf([
    tv(1, 1, 3, 1),
    tv(1, 0, 1, 2),
    tv(1, 1, 1, 3),
  ]);
  assert.deepEqual(
    seasons.map((s) => s.season),
    [1, 0],
  );
  assert.deepEqual(
    seasons[0].episodes.map((e) => e.episode),
    [1, 3],
  );
});

test("search matches titles and episode names", () => {
  const { all } = groupHistory([
    tv(1, 1, 1, 10, { episodeName: "The Pilot" }),
    movie(2, 20, { title: "Arrival" }),
  ]);
  assert.deepEqual(filterGroups(all, "arriv").map((g) => g.id), [2]);
  assert.deepEqual(filterGroups(all, "pilot").map((g) => g.id), [1]);
  assert.equal(filterGroups(all, "   ").length, 2);
  assert.equal(filterGroups(all, "zzz").length, 0);
});

test("seasonProgress counts watched episodes", () => {
  const season = { season: 1, episodes: [tv(1, 1, 1, 1), tv(1, 1, 2, 2)] };
  assert.equal(seasonProgress(season, {}), 0);
  assert.equal(seasonProgress(season, { tv_1_s1e1: true }), 0.5);
  assert.equal(
    seasonProgress(season, { tv_1_s1e1: true, tv_1_s1e2: true }),
    1,
  );
  assert.equal(seasonProgress({ episodes: [] }, {}), 0);
});
