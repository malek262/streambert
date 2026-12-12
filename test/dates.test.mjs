import test from "node:test";
import assert from "node:assert/strict";
import {
  isFutureDate,
  isUnreleasedItem,
  localDate,
  localDaysAgo,
} from "../src/utils/dates.mjs";

test("localDate uses the local calendar day", () => {
  assert.equal(localDate(new Date(2026, 11, 6, 23, 59)), "2026-12-06");
  assert.equal(localDate(new Date(2026, 0, 1, 0, 0)), "2026-01-01");
});

test("localDaysAgo walks the local calendar", () => {
  const from = new Date(2026, 0, 3);
  assert.equal(localDaysAgo(1, from), "2026-01-02");
  assert.equal(localDaysAgo(3, from), "2025-12-31");
  assert.equal(localDaysAgo(-1, from), "2026-01-04");
  assert.equal(localDaysAgo(0, from), "2026-01-03");
});

test("a title released today is not in the future", () => {
  assert.equal(isFutureDate(localDate()), false);
  assert.equal(isFutureDate(localDaysAgo(1)), false);
  assert.equal(isFutureDate(localDaysAgo(-1)), true);
  assert.equal(isFutureDate(localDaysAgo(-365)), true);
});

test("unusable dates are never in the future", () => {
  assert.equal(isFutureDate(""), false);
  assert.equal(isFutureDate(null), false);
  assert.equal(isFutureDate(undefined), false);
  assert.equal(isFutureDate("2026"), false);
  assert.equal(isFutureDate("not a date"), false);
});

test("isUnreleasedItem reads either date field", () => {
  const today = localDate();
  const tomorrow = localDaysAgo(-1);
  assert.equal(isUnreleasedItem({ release_date: today }), false);
  assert.equal(isUnreleasedItem({ first_air_date: tomorrow }), true);
  assert.equal(isUnreleasedItem({ release_date: tomorrow }), true);
  assert.equal(isUnreleasedItem({}), false);
  assert.equal(isUnreleasedItem(null), false);
});
