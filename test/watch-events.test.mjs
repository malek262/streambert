import assert from "node:assert/strict";
import test from "node:test";
import {
  EVENT_SOURCE,
  eventsToHistory,
  eventsToWatched,
  eventsToWatchedItems,
  eventTitleKeys,
  makeWatchEvent,
  migrateLegacyState,
  pruneEvents,
  removeWatchEvent,
  removeWatchEventsForTitle,
  setWatchedFlag,
  upsertWatchEvent,
} from "../src/utils/watchEvents.mjs";

const movie = { id: 12, media_type: "movie", title: "Movie", poster_path: "/p.jpg" };
const episode = {
  id: 45,
  media_type: "tv",
  name: "Show",
  season: 1,
  episode: 2,
  episodeName: "Pilot",
};

test("a played event is not watched but is history", () => {
  const event = makeWatchEvent(movie, { source: EVENT_SOURCE.PLAYED, at: 1000 });
  assert.equal(event.key, "movie_12");
  assert.equal(event.watched, false);
  assert.equal(event.history, true);
  assert.equal(eventsToHistory([event])[0].watchedAt, 1000);
  assert.deepEqual(eventsToWatched([event]), {});
});

test("a marked event carries metadata and lands in both tabs", () => {
  const event = makeWatchEvent(episode, { source: EVENT_SOURCE.MARKED, at: 2000 });
  assert.equal(event.key, "tv_45_s1e2");
  assert.equal(event.watched, true);
  const history = eventsToHistory([event]);
  assert.equal(history.length, 1);
  assert.equal(history[0].episodeName, "Pilot");
  assert.deepEqual(eventsToWatched([event]), { tv_45_s1e2: true });
  assert.equal(eventsToWatchedItems([event]).tv_45_s1e2.watchedAt, 2000);
});

test("upsert keeps one event per key and merges missing metadata", () => {
  const first = makeWatchEvent(episode, { at: 1000, source: EVENT_SOURCE.PLAYED });
  const second = makeWatchEvent(
    { id: 45, media_type: "tv", season: 1, episode: 2 },
    { at: 5000, source: EVENT_SOURCE.AUTO },
  );
  const events = upsertWatchEvent(upsertWatchEvent([], first), second);
  assert.equal(events.length, 1);
  assert.equal(events[0].at, 5000);
  assert.equal(events[0].episodeName, "Pilot", "older metadata survives");
  assert.equal(events[0].watched, true, "auto-mark makes it watched");
});

test("unmarking keeps the history row", () => {
  let events = [makeWatchEvent(movie, { source: EVENT_SOURCE.MARKED, at: 10 })];
  events = setWatchedFlag(events, "movie_12", false);
  assert.equal(events[0].watched, false);
  assert.equal(eventsToHistory(events).length, 1);
  assert.deepEqual(eventsToWatched(events), {});
});

test("marking a key that has no event creates one", () => {
  const events = setWatchedFlag([], "movie_12", true, movie);
  assert.equal(events.length, 1);
  assert.equal(events[0].watched, true);
  assert.equal(events[0].source, EVENT_SOURCE.MARKED);
});

test("history can be switched off without losing the watched flag", () => {
  const event = makeWatchEvent(movie, { source: EVENT_SOURCE.MARKED, history: false });
  assert.equal(eventsToHistory([event]).length, 0);
  assert.deepEqual(eventsToWatched([event]), { movie_12: true });
});

test("removal works per key and per title", () => {
  const events = [
    makeWatchEvent(movie, { at: 1 }),
    makeWatchEvent(episode, { at: 2 }),
    makeWatchEvent({ ...episode, episode: 3 }, { at: 3 }),
  ];
  assert.equal(removeWatchEvent(events, "tv_45_s1e2").length, 2);
  assert.equal(removeWatchEventsForTitle(events, "tv_45").length, 1);
  assert.equal(eventTitleKeys(events).size, 2);
});

test("legacy stores migrate into one list", () => {
  const events = migrateLegacyState({
    history: [
      {
        id: 45,
        media_type: "tv",
        title: "Show",
        season: 1,
        episode: 2,
        watchedAt: 100,
        genres: [{ id: 18, name: "Drama" }],
      },
      { id: 12, media_type: "movie", title: "Movie", watchedAt: 50 },
    ],
    watched: { tv_45_s1e2: true, movie_99: true },
    watchedItems: {
      movie_99: { id: 99, media_type: "movie", title: "Old", watchedAt: 10 },
    },
  });

  const keys = events.map((event) => event.key).sort();
  assert.deepEqual(keys, ["movie_12", "movie_99", "tv_45_s1e2"]);

  const showEvent = events.find((event) => event.key === "tv_45_s1e2");
  assert.equal(showEvent.watched, true, "history row gains the flag");
  assert.equal(showEvent.title, "Show");
  assert.deepEqual(showEvent.genres, [{ id: 18, name: "Drama" }]);

  const bare = events.find((event) => event.key === "movie_99");
  assert.equal(bare.title, "Old");
  assert.equal(bare.watched, true);
});

test("pruning keeps the newest event of every title", () => {
  const now = Date.now();
  const old = now - 800 * 24 * 60 * 60 * 1000;
  const events = [
    makeWatchEvent({ id: 1, media_type: "tv", season: 1, episode: 1 }, { at: old }),
    makeWatchEvent({ id: 1, media_type: "tv", season: 1, episode: 2 }, { at: now }),
    makeWatchEvent({ id: 2, media_type: "movie" }, { at: old }),
  ];
  const pruned = pruneEvents(events, { now, maxAgeDays: 730, maxEvents: 4000 });
  const keys = pruned.map((event) => event.key).sort();
  assert.deepEqual(keys, ["movie_2", "tv_1_s1e2"]);

  const capped = pruneEvents(
    [
      makeWatchEvent({ id: 3, media_type: "tv", season: 1, episode: 1 }, { at: now - 3000 }),
      makeWatchEvent({ id: 3, media_type: "tv", season: 1, episode: 2 }, { at: now - 2000 }),
      makeWatchEvent({ id: 3, media_type: "tv", season: 1, episode: 3 }, { at: now - 1000 }),
      makeWatchEvent({ id: 4, media_type: "movie" }, { at: now - 500 }),
    ],
    { now, maxEvents: 1, maxAgeDays: 3650 },
  );
  assert.deepEqual(
    capped.map((event) => event.key).sort(),
    ["movie_4", "tv_3_s1e3"],
    "the cap drops older episodes but never a title entirely",
  );
});
