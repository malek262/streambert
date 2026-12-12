import test from "node:test";
import assert from "node:assert/strict";
import { formatRelative } from "../src/utils/relativeTime.mjs";

const NOW = Date.UTC(2026, 11, 6, 12, 0, 0);
const DAY = 24 * 60 * 60 * 1000;

test("recent timestamps read as relative time", () => {
  assert.match(formatRelative(NOW - 3 * DAY, "en", NOW), /3 days ago/);
  assert.match(formatRelative(NOW - 2 * 60 * 60 * 1000, "en", NOW), /2 hours ago/);
  assert.match(formatRelative(NOW - 40 * DAY, "en", NOW), /month/);
  assert.match(formatRelative(NOW - 400 * DAY, "en", NOW), /year/);
});

test("the future and the present are handled", () => {
  assert.match(formatRelative(NOW + 2 * DAY, "en", NOW), /in 2 days/);
  assert.match(formatRelative(NOW - 10 * 1000, "en", NOW), /now|minute/i);
});

test("unusable input yields an empty string", () => {
  assert.equal(formatRelative(0, "en", NOW), "");
  assert.equal(formatRelative(null, "en", NOW), "");
  assert.equal(formatRelative(undefined, "en", NOW), "");
  assert.equal(formatRelative("nope", "en", NOW), "");
});

test("an unknown language falls back instead of throwing", () => {
  assert.match(formatRelative(NOW - 3 * DAY, "xx-YY", NOW), /3 days ago/);
});
