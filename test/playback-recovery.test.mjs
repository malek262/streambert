import assert from "node:assert/strict";
import test from "node:test";
import {
  createPlaybackRecovery,
  waitForPlayerFile,
} from "../src/utils/playbackRecovery.mjs";

for (const error of ["token-expired", "no-config"]) {
  test(`${error}: refresh the same server once, then use only its fresh alternatives`, () => {
    const recovery = createPlaybackRecovery();
    recovery.open(["first", "stale"]);
    assert.equal(recovery.failed(error), "refresh");
    recovery.open(["first-renewed", "second"]);
    assert.equal(recovery.failed(error), "second");
    assert.equal(recovery.failed(error), null);
    const manual = createPlaybackRecovery();
    manual.open(["first"]);
    assert.equal(manual.failed(error), "refresh");
  });
}

test("a late 403 from the previous episode cannot restart this one or spend its retries", () => {
  const recovery = createPlaybackRecovery();
  const url = "http://127.0.0.1:1234/player?t=new";
  assert.equal(recovery.expired(url, "old"), "ignore");
  assert.equal(recovery.expired(null, "new"), "ignore");
  assert.equal(recovery.expired("https://example.com/player?t=new", "new"), "ignore");
  assert.equal(recovery.expired(url, "new"), "refresh");
  assert.equal(recovery.expired(`${url}2`, "new2"), "refresh");
  assert.equal(recovery.expired(`${url}3`, "old"), "ignore");
  assert.equal(recovery.expired(`${url}3`, "new3"), "exhausted");
});

test("a redirect can interrupt the guest read before the player is ready", async () => {
  let reads = 0;
  const file = await waitForPlayerFile(
    async () => {
      if (++reads === 1) throw new Error("navigating");
      return reads === 2 ? null : "https://cdn.test/movie.m3u8";
    },
    { intervalMs: 1 },
  );
  assert.equal(file, "https://cdn.test/movie.m3u8");
});

test("a stuck guest still times out and a cancelled read cannot start a stale episode", async () => {
  assert.equal(
    await waitForPlayerFile(() => new Promise(() => {}), { timeoutMs: 10 }),
    null,
  );
  const controller = new AbortController();
  const pending = waitForPlayerFile(async () => "https://cdn.test/old.m3u8", {
    signal: controller.signal,
  });
  controller.abort();
  assert.equal(await pending, null);
});
