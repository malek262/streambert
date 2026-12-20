import assert from "node:assert/strict";
import test from "node:test";
import { seasonSummary, heroEpisode } from "../src/utils/seriesHero.mjs";

test("specials are counted separately from numbered seasons", () => {
  const seasons = [1, 2, 0].map((season_number) => ({
    season_number,
    episode_count: season_number ? 10 : 3,
  }));
  assert.deepEqual(seasonSummary(seasons, 3), { regular: 2, specials: 3 });
  assert.deepEqual(seasonSummary([], 4), { regular: 4, specials: 0 });
  assert.deepEqual(seasonSummary(seasons.slice(2), 1), { regular: 0, specials: 3 });
});

const episodes = [1, 2, 3, 4].map((episode_number) => ({
  episode_number,
  air_date: episode_number === 4 ? "future" : null,
}));
const options = {
  episodes,
  seriesKey: "tv_7",
  season: 1,
  isUnreleased: (date) => date === "future",
  watched: { tv_7_s1e1: true },
  progress: { tv_7_s1e1: 42, tv_7_s1e3: 38, tv_7_s1e4: 70 },
};

test("resume beats an earlier gap and ignores stale progress on watched/future episodes", () => {
  assert.deepEqual(heroEpisode(options), { episode: episodes[2], resume: true });
  assert.equal(heroEpisode({ ...options, restricted: true }), null);
  assert.equal(heroEpisode({ ...options, watched: { tv_7: true } }), null);
});

test("prefer the requested resume and use the selected season's keys", () => {
  const progress = { ...options.progress, tv_7_s1e2: 24 };
  assert.equal(
    heroEpisode({ ...options, progress, preferred: 3 }).episode,
    episodes[2],
  );
  assert.deepEqual(heroEpisode({ ...options, season: 0 }), {
    episode: episodes[0],
    resume: false,
  });
  assert.deepEqual(heroEpisode({ ...options, progress: { tv_7_s1e2: 98 } }), {
    episode: episodes[2],
    resume: false,
  });
  assert.equal(heroEpisode({ ...options, episodes: episodes.slice(3) }), null);
});
