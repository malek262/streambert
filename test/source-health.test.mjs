import assert from "node:assert/strict";
import test from "node:test";
import {
  FAIL_THRESHOLD,
  UNAVAILABLE_MS,
  failureCount,
  isUnavailable,
  prune,
  recordFailure,
  recordSuccess,
} from "../src/utils/sourceHealthState.mjs";

const NOW = 1_700_000_000_000;

test("a source is only marked unavailable after repeated failures", () => {
  let state = {};
  for (let i = 1; i < FAIL_THRESHOLD; i++) {
    state = recordFailure(state, "vidsrc", NOW, "ERR_NAME_NOT_RESOLVED");
    assert.equal(isUnavailable(state, "vidsrc", NOW), false);
    assert.equal(failureCount(state, "vidsrc"), i);
  }
  state = recordFailure(state, "vidsrc", NOW, "ERR_NAME_NOT_RESOLVED");
  assert.equal(isUnavailable(state, "vidsrc", NOW), true);
  assert.equal(state.vidsrc.reason, "ERR_NAME_NOT_RESOLVED");
});

test("a working load ends the failure streak", () => {
  let state = {};
  state = recordFailure(state, "vidlink", NOW, "x");
  state = recordFailure(state, "vidlink", NOW, "x");
  state = recordSuccess(state, "vidlink", NOW);
  assert.equal(failureCount(state, "vidlink"), 0);
  assert.equal(isUnavailable(state, "vidlink", NOW), false);
});

test("the cooldown expires and the source becomes selectable again", () => {
  let state = {};
  for (let i = 0; i < FAIL_THRESHOLD; i++) state = recordFailure(state, "aether", NOW, "x");
  assert.equal(isUnavailable(state, "aether", NOW), true);
  assert.equal(isUnavailable(state, "aether", NOW + UNAVAILABLE_MS - 1), true);
  assert.equal(isUnavailable(state, "aether", NOW + UNAVAILABLE_MS + 1), false);
});

test("unknown sources and other sources' records are untouched", () => {
  let state = {};
  state = recordFailure(state, "vidsrc", NOW, "x");
  assert.equal(isUnavailable(state, "vidfast", NOW), false);
  assert.equal(isUnavailable(state, "does-not-exist", NOW), false);
  assert.equal(failureCount(state, "does-not-exist"), 0);
  assert.deepEqual(recordFailure(state, "", NOW, "x"), state);
});

test("recording never mutates the previous state", () => {
  const before = { vidsrc: { failures: 1, lastFailure: 1, lastSuccess: 0, unavailableUntil: 0, reason: null } };
  const snapshot = JSON.stringify(before);
  const after = recordFailure(before, "vidsrc", NOW, "x");
  assert.equal(JSON.stringify(before), snapshot);
  assert.notEqual(after, before);
  assert.equal(failureCount(after, "vidsrc"), 2);
});

test("prune drops records that no longer matter", () => {
  let state = {};
  for (let i = 0; i < FAIL_THRESHOLD; i++) state = recordFailure(state, "dead", NOW, "x");
  state = recordSuccess(state, "healthy", NOW);

  const pruned = prune(state, NOW + UNAVAILABLE_MS + 8 * 24 * 60 * 60 * 1000);
  assert.deepEqual(pruned, {});
  // an active cooldown survives
  const active = prune(state, NOW);
  assert.equal(isUnavailable(active, "dead", NOW), true);
});
