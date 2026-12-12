import assert from "node:assert/strict";
import test from "node:test";
import {
  createProgressState,
  normalizePlayerMessage,
  readProgressState,
  applyPlayerMessage,
} from "../src/utils/playerEventState.mjs";

test("normalizes BingeAPI time and duration events", () => {
  const time = normalizePlayerMessage("bingeapi", {
    origin: "https://bingeapi.st",
    data: { source: "bingeapi_player", event: "time", info: 42 },
  });
  const duration = normalizePlayerMessage("bingeapi", {
    origin: "https://bingeapi.st",
    data: { source: "bingeapi_player", event: "duration", info: 120 },
  });

  assert.deepEqual(time, { event: "timeupdate", currentTime: 42 });
  assert.deepEqual(duration, { event: "duration", duration: 120 });
});

test("normalizes VidLink and VixSrc PLAYER_EVENT payloads", () => {
  const message = normalizePlayerMessage("vidlink", {
    origin: "https://vidlink.pro",
    data: {
      type: "PLAYER_EVENT",
      data: { event: "timeupdate", currentTime: 12, duration: 90 },
    },
  });

  assert.deepEqual(message, {
    event: "timeupdate",
    currentTime: 12,
    duration: 90,
  });
  assert.equal(
    normalizePlayerMessage("vixsrc", {
      origin: "https://vixsrc.to",
      data: { type: "PLAYER_EVENT", data: { event: "play" } },
    }).event,
    "play",
  );
});

test("rejects forged or malformed provider messages", () => {
  assert.equal(
    normalizePlayerMessage("bingeapi", {
      origin: "https://evil.invalid",
      data: { source: "bingeapi_player", event: "time", info: 1 },
    }),
    null,
  );
  assert.equal(
    normalizePlayerMessage("vidlink", {
      origin: "https://vidlink.pro",
      data: { type: "OTHER_EVENT", data: {} },
    }),
    null,
  );
});

test("tracks a fresh playing snapshot and ignores stale or paused state", () => {
  const state = createProgressState();
  applyPlayerMessage(state, { event: "duration", duration: 100 }, 1000);
  applyPlayerMessage(
    state,
    { event: "timeupdate", currentTime: 25, duration: 100 },
    2000,
  );

  assert.deepEqual(readProgressState(state, 3000), {
    currentTime: 25,
    duration: 100,
    recentUserSeek: false,
    lastUserSeekTo: null,
  });

  applyPlayerMessage(state, { event: "pause" }, 4000);
  assert.equal(readProgressState(state, 5000), null);
  assert.equal(readProgressState(state, 20000), null);
});

test("BingeAPI server changes are normalized", () => {
  const message = normalizePlayerMessage("bingeapi", {
    origin: "https://bingeapi.st",
    data: { source: "bingeapi_player", event: "serverchange", info: "Yildun" },
  });
  assert.deepEqual(message, { event: "serverchange", server: "Yildun" });

  const state = createProgressState();
  applyPlayerMessage(state, message);
  assert.equal(state.server, "Yildun");

  assert.equal(
    normalizePlayerMessage("bingeapi", {
      origin: "https://bingeapi.st",
      data: { source: "bingeapi_player", event: "serverchange", info: 42 },
    }),
    null,
  );
});
