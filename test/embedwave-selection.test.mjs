import assert from "node:assert/strict";
import test from "node:test";
import {
  createAutoRequestId,
  guestLoadCounts,
  isLocalPlaybackUrl,
  parseQualitySignal,
  providerNeedsRetry,
  samePlaybackLocation,
} from "../src/utils/embedwaveSelection.mjs";

test("providers that only lost one sweep stay retryable", () => {
  for (const status of [
    "cooldown",
    "timeout",
    "skipped",
    "pending",
    "error",
    "empty",
  ]) {
    assert.equal(providerNeedsRetry({ status }), true, status);
  }
  assert.equal(providerNeedsRetry({ status: "cooldown", unavailable: true }), true);
});

test("providers that answered with a file are not marked for retry", () => {
  assert.equal(providerNeedsRetry({ status: "ok", count: 3 }), false);
  assert.equal(providerNeedsRetry(null), false);
});

test("the blank guest page of an async source never counts as a load", () => {
  assert.equal(
    guestLoadCounts({
      asyncSource: true,
      hasResolvedUrl: false,
      guestUrl: "about:blank",
    }),
    false,
  );
  assert.equal(
    guestLoadCounts({
      asyncSource: true,
      hasResolvedUrl: true,
      guestUrl: "about:blank",
    }),
    false,
  );
  assert.equal(
    guestLoadCounts({ asyncSource: true, hasResolvedUrl: true, guestUrl: "" }),
    false,
  );
  assert.equal(
    guestLoadCounts({
      asyncSource: true,
      hasResolvedUrl: true,
      guestUrl: "http://127.0.0.1:4567/player",
    }),
    true,
  );
});

test("direct sources keep counting their own load", () => {
  assert.equal(
    guestLoadCounts({
      asyncSource: false,
      hasResolvedUrl: false,
      guestUrl: "about:blank",
    }),
    true,
  );
});

test("each auto request gets a distinct id", () => {
  const seen = new Set();
  for (let i = 0; i < 50; i += 1) {
    const id = createAutoRequestId();
    assert.match(id, /^auto-[a-z0-9]+-[a-z0-9]+$/);
    assert.equal(seen.has(id), false, id);
    seen.add(id);
  }
});

test("only the documented quality signal yields a slot", () => {
  assert.equal(parseQualitySignal("__streambert_quality:0"), 0);
  assert.equal(parseQualitySignal("__streambert_quality:12"), 12);
  assert.equal(parseQualitySignal("__streambert_quality:-1"), null);
  assert.equal(parseQualitySignal("__streambert_quality:1.5"), null);
  assert.equal(parseQualitySignal("__streambert_quality:abc"), null);
  assert.equal(parseQualitySignal("other:2"), null);
  assert.equal(parseQualitySignal(null), null);
});

test("quality signals only count on the local player page", () => {
  const local = "http://127.0.0.1:4567/player?t=abc";
  assert.equal(isLocalPlaybackUrl(local), true);
  assert.equal(isLocalPlaybackUrl("http://127.0.0.1:4567/proxy?url=x"), false);
  assert.equal(isLocalPlaybackUrl("https://127.0.0.1:4567/player?t=abc"), false);
  assert.equal(isLocalPlaybackUrl("http://localhost:4567/player?t=abc"), false);
  assert.equal(isLocalPlaybackUrl("about:blank"), false);
  assert.equal(isLocalPlaybackUrl(""), false);

  assert.equal(samePlaybackLocation(local, local), true);
  assert.equal(
    samePlaybackLocation("http://127.0.0.1:4567/player?t=other", local),
    false,
  );
  assert.equal(samePlaybackLocation("about:blank", local), false);
  assert.equal(samePlaybackLocation(local, null), false);
  assert.equal(
    samePlaybackLocation(
      "http://127.0.0.1:4567/player?t=abc",
      "https://cdn.example/video.mp4",
    ),
    false,
  );
});
