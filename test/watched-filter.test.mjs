import assert from "node:assert/strict";
import test from "node:test";
import {
  buildHistoryTitleKeys,
  buildWatchedTitleKeys,
  filterRowItems,
  seenState,
  shouldHideFromRows,
  titleKeyOf,
} from "../src/utils/watchedFilter.mjs";
import {
  continueTarget,
  nextEpisodeOf,
  nextUpForRow,
  normalizeSeasonCounts,
} from "../src/utils/nextUp.mjs";

const movie = { id: 12, media_type: "movie" };
const show = { id: 45, media_type: "tv" };

test("title keys follow the media type", () => {
  assert.equal(titleKeyOf(movie), "movie_12");
  assert.equal(titleKeyOf(show), "tv_45");
  assert.equal(titleKeyOf({ id: 7, first_air_date: "2020-01-01" }), "tv_7");
  assert.equal(titleKeyOf(null), "");
});

test("an episode flag marks the whole title as watched", () => {
  const watchedKeys = buildWatchedTitleKeys({ tv_45_s1e2: true, movie_12: true });
  assert.ok(watchedKeys.has("tv_45"));
  assert.ok(watchedKeys.has("movie_12"));
  assert.equal(watchedKeys.size, 2);
});

test("flags that are off are ignored", () => {
  assert.equal(buildWatchedTitleKeys({ movie_12: false }).size, 0);
});

test("history keys cover every played title", () => {
  const keys = buildHistoryTitleKeys([
    { id: 45, media_type: "tv", season: 1, episode: 2 },
    { id: 45, media_type: "tv", season: 1, episode: 3 },
    { id: 12, media_type: "movie" },
  ]);
  assert.equal(keys.size, 2);
});

test("seen state distinguishes started from watched", () => {
  const sets = {
    watchedKeys: buildWatchedTitleKeys({ movie_12: true }),
    historyKeys: buildHistoryTitleKeys([{ id: 45, media_type: "tv" }]),
    hiddenKeys: new Set(["movie_7"]),
  };
  assert.equal(seenState(movie, sets), "watched");
  assert.equal(seenState(show, sets), "started");
  assert.equal(seenState({ id: 7, media_type: "movie" }, sets), "hidden");
  assert.equal(seenState({ id: 99, media_type: "movie" }, sets), "none");
});

test("hide modes behave as documented", () => {
  const sets = {
    watchedKeys: buildWatchedTitleKeys({ movie_12: true }),
    historyKeys: buildHistoryTitleKeys([{ id: 45, media_type: "tv" }]),
    hiddenKeys: new Set(),
  };
  assert.equal(shouldHideFromRows(movie, sets, "watched"), true);
  assert.equal(shouldHideFromRows(show, sets, "watched"), false);
  assert.equal(shouldHideFromRows(show, sets, "started"), true);
  assert.equal(shouldHideFromRows(movie, sets, "off"), false);
  assert.deepEqual(
    filterRowItems([movie, show, { id: 1, media_type: "movie" }], sets, "watched").map(
      (item) => item.id,
    ),
    [45, 1],
  );
});

test("season counts are normalized and specials kept out of the way", () => {
  const counts = normalizeSeasonCounts([
    { season_number: 2, episode_count: 8 },
    { season_number: 0, episode_count: 3 },
    { season_number: 1, episode_count: 10 },
    { season_number: 3, episode_count: 0 },
  ]);
  assert.deepEqual(counts.map((s) => s.season_number), [0, 1, 2]);
});

test("next episode stays inside the season, then advances", () => {
  const counts = [
    { season_number: 1, episode_count: 3 },
    { season_number: 2, episode_count: 2 },
  ];
  assert.deepEqual(nextEpisodeOf({ season: 1, episode: 1 }, counts), {
    season: 1,
    episode: 2,
  });
  assert.deepEqual(nextEpisodeOf({ season: 1, episode: 3 }, counts), {
    season: 2,
    episode: 1,
  });
  assert.equal(nextEpisodeOf({ season: 2, episode: 2 }, counts), null);
  assert.equal(nextEpisodeOf({ season: 1, episode: 1 }, []), null);
});

test("specials never become an advance target", () => {
  const counts = [
    { season_number: 0, episode_count: 5 },
    { season_number: 1, episode_count: 4 },
  ];
  assert.deepEqual(nextEpisodeOf({ season: 1, episode: 4 }, counts), null);
  assert.deepEqual(nextEpisodeOf({ season: 0, episode: 5 }, counts), {
    season: 1,
    episode: 1,
  });
});

test("next up for a row needs season counts for that show", () => {
  const countsByShow = { tv_45: [{ season_number: 1, episode_count: 3 }] };
  assert.deepEqual(nextUpForRow({ id: 45, media_type: "tv", season: 1, episode: 2 }, countsByShow), {
    season: 1,
    episode: 3,
  });
  assert.equal(nextUpForRow({ id: 45, media_type: "tv", season: 1, episode: 2 }, {}), null);
  assert.equal(nextUpForRow({ id: 12, media_type: "movie" }, countsByShow), null);
});

test("continue target labels resume vs next", () => {
  const countsByShow = { tv_45: [{ season_number: 1, episode_count: 3 }] };
  assert.deepEqual(
    continueTarget({ id: 45, media_type: "tv", season: 1, episode: 2 }, countsByShow),
    { kind: "next", season: 1, episode: 3 },
  );
  assert.deepEqual(
    continueTarget({ id: 45, media_type: "tv", season: 1, episode: 3 }, countsByShow),
    { kind: "resume", season: 1, episode: 3 },
  );
  assert.deepEqual(continueTarget({ id: 12, media_type: "movie" }, countsByShow), {
    kind: "resume",
    season: null,
    episode: null,
  });
});
