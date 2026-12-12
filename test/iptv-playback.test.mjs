import assert from "node:assert/strict";
import test from "node:test";
import {
  IDENTITY_GRACE_MS,
  PLAYER_WAIT_MS,
  STALL_MS,
  createPlaybackSession,
  filterChannels,
  genreId,
  identifyChannel,
  isFavorite,
  normalizeChannelName,
  recordChannelResult,
  stepPlayback,
  toggleFavorite,
} from "../src/utils/iptvDirectory.mjs";

const sample = (time, extra = {}) => ({
  player: true,
  failed: false,
  time,
  ready: 4,
  paused: false,
  seeking: false,
  starting: true,
  name: "History HD",
  ...extra,
});

test("player identity uses the catalog naming and never guesses", () => {
  assert.equal(
    normalizeChannelName(
      'like Gecko) Chrome/150 Safari/537.36" group-title="Doc",History HD [Not 24/7]',
    ),
    "History HD",
  );
  assert.equal(normalizeChannelName("  History   HD  [Geo-blocked]"), "History HD");
  assert.equal(identifyChannel("History HD", "history  hd"), "match");
  assert.equal(identifyChannel("History HD", "History HD [Geo-blocked]"), "match");
  assert.equal(identifyChannel("History HD", ""), "unknown");
  assert.equal(identifyChannel("History HD", null), "unknown");
  assert.equal(identifyChannel("History HD", "Other station"), "mismatch");
});

test("genre ids are stable slugs for the known category translations", () => {
  assert.equal(genreId("Documentary"), "documentary");
  assert.equal(genreId("  News "), "news");
  assert.equal(genreId("Kids & Family"), "kids-and-family");
  assert.equal(genreId("Café"), "cafe");
  assert.equal(genreId(""), "");
});

test("search also matches a channel's groups so the category filter is usable", () => {
  const rows = [
    {
      key: "a",
      name: "Alpha",
      country: "us",
      groups: ["Documentary"],
      languages: ["en"],
    },
    { key: "b", name: "Bravo", country: "us", groups: ["Movies"], languages: ["en"] },
  ];
  assert.deepEqual(
    filterChannels(rows, { query: "documentary" }).map((row) => row.key),
    ["a"],
  );
});

test("a missing official player fails after the bound instead of polling forever", () => {
  const start = 5_000;
  let result = stepPlayback(createPlaybackSession("History HD"), null, start);
  assert.equal(result.phase, "opening");
  assert.equal(result.outcome, null);

  result = stepPlayback(result.session, { player: false }, start + PLAYER_WAIT_MS - 1);
  assert.equal(result.outcome, null);

  result = stepPlayback(result.session, { player: false }, start + PLAYER_WAIT_MS);
  assert.equal(result.outcome, "failed");
  assert.equal(result.phase, "failed");
});

test("a player waiting for a manual Play may sit ready indefinitely", () => {
  let session = createPlaybackSession("History HD");
  let result;
  for (let tick = 0; tick < 2000; tick++) {
    result = stepPlayback(
      session,
      sample(0, { paused: true, starting: false }),
      tick * 650,
    );
    session = result.session;
    assert.equal(result.outcome, null);
    assert.equal(result.phase, "ready");
  }
});

test("playback confirms only after two advances in the scoped player", () => {
  let session = createPlaybackSession("History HD");
  let result = stepPlayback(session, sample(10), 0);
  session = result.session;
  assert.equal(result.outcome, null);
  result = stepPlayback(session, sample(11), 650);
  session = result.session;
  assert.equal(result.outcome, null);
  result = stepPlayback(session, sample(12), 1_300);
  assert.equal(result.outcome, "played");
  assert.equal(result.phase, "live");
});

test("a station showing another name never counts as proof and fails closed", () => {
  let session = createPlaybackSession("History HD");
  let result;
  for (let tick = 0; tick < 20; tick++) {
    result = stepPlayback(
      session,
      sample(tick + 10, { name: "Other station" }),
      tick * 650,
    );
    session = result.session;
    assert.notEqual(result.outcome, "played");
    if (result.outcome === "failed") break;
    assert.ok(tick * 650 < IDENTITY_GRACE_MS);
  }
  assert.equal(result.outcome, "failed");
});

test("an unknown name plate stays honestly unverified while media still plays", () => {
  let session = createPlaybackSession("History HD");
  let result = stepPlayback(session, sample(10, { name: null }), 0);
  session = result.session;
  result = stepPlayback(session, sample(11, { name: null }), 650);
  session = result.session;
  result = stepPlayback(session, sample(12, { name: null }), 1_300);
  assert.equal(result.outcome, "played");
  assert.equal(result.session.identity, "unknown");
});

test("a stalled playing feed is bounded and advances keep the window open", () => {
  let session = createPlaybackSession("History HD");
  let result = stepPlayback(session, sample(10), 0);
  session = result.session;
  result = stepPlayback(session, sample(10.5), 650);
  session = result.session;
  assert.equal(result.outcome, null);
  result = stepPlayback(session, sample(11), 1_300);
  session = result.session;
  assert.equal(result.outcome, "played");
  // lastMovement is now 1300; silence beyond the stall window fails.
  result = stepPlayback(session, sample(11), 1_300 + STALL_MS - 1);
  session = result.session;
  assert.equal(result.outcome, null);
  result = stepPlayback(session, sample(11), 1_300 + STALL_MS);
  assert.equal(result.outcome, "failed");
});

test("a favourite keeps its own row, so it survives a playlist change", () => {
  const channel = {
    key: "k1",
    embed: "https://tv.nontongo.win/embed/channel/41?source=documentary",
    name: "Curiosity NOW EN",
    displayName: "Curiosity NOW EN",
    country: "us",
    logo: "https://i.imgur.com/logo.png",
    quality: "1080p",
    groups: ["Documentary"],
    languages: ["en"],
    geoBlocked: false,
    limitedHours: true,
  };
  assert.equal(isFavorite([], "k1"), false);

  const one = toggleFavorite([], channel, "documentary");
  assert.equal(isFavorite(one, "k1"), true);
  assert.equal(one.length, 1);
  assert.equal(one[0].sourceId, "documentary");
  assert.equal(one[0].embed, channel.embed);
  assert.deepEqual(one[0].groups, ["Documentary"]);
  assert.deepEqual(one[0].languages, ["en"]);
  assert.equal(one[0].limitedHours, true);
  // the snapshot is a copy: the guide row may change or disappear
  channel.groups.push("Science");
  assert.deepEqual(one[0].groups, ["Documentary"]);

  // the favourites list answers the same filters as the guide
  const health = recordChannelResult({}, "k1", "played", 1_000);
  assert.deepEqual(
    filterChannels(one, { language: "en", group: "Documentary", now: 2_000 }, health).map((row) => row.key),
    ["k1"],
  );
  assert.deepEqual(filterChannels(one, { language: "de", now: 2_000 }, health), []);

  const two = toggleFavorite(one, channel, "documentary");
  assert.equal(two.length, 0);
  assert.equal(isFavorite(two, "k1"), false);
  // a row without a key never enters the list
  assert.deepEqual(toggleFavorite(two, { name: "broken" }, "documentary"), two);
});
