import test from "node:test";
import assert from "node:assert/strict";
import {
  addDays,
  atTime,
  clockOf,
  dayOffset,
  defaultStart,
  intoFuture,
  quickStarts,
  roundUpToStep,
  startOfDay,
  untilParts,
} from "../src/utils/scheduleTime.mjs";

const at = (y, m, d, h = 0, min = 0) => new Date(y, m - 1, d, h, min, 0, 0).getTime();

test("startOfDay drops the clock", () => {
  assert.equal(startOfDay(at(2026, 12, 19, 14, 35)), at(2026, 12, 19));
});

test("atTime sets the clock of a calendar day", () => {
  assert.equal(atTime(at(2026, 12, 19, 3, 0), 20, 5), at(2026, 12, 19, 20, 5));
});

test("addDays crosses months and years", () => {
  assert.equal(addDays(at(2026, 12, 31, 9, 0), 1), at(2027, 1, 1));
  assert.equal(addDays(at(2026, 3, 1), -1), at(2026, 2, 28));
});

test("roundUpToStep lands on a whole five minutes", () => {
  assert.equal(roundUpToStep(at(2026, 12, 19, 10, 1)), at(2026, 12, 19, 10, 5));
  assert.equal(roundUpToStep(at(2026, 12, 19, 10, 5)), at(2026, 12, 19, 10, 5));
  assert.equal(roundUpToStep(at(2026, 12, 19, 10, 57)), at(2026, 12, 19, 11, 0));
});

test("defaultStart is an hour ahead on a whole step", () => {
  const now = at(2026, 12, 19, 10, 1);
  const start = defaultStart(now);
  assert.equal(start, at(2026, 12, 19, 11, 5));
  assert.equal(new Date(start).getMinutes() % 5, 0);
  assert.equal(new Date(start).getSeconds(), 0);
});

test("intoFuture moves a past clock time to the next day", () => {
  const now = at(2026, 12, 19, 22, 0);
  assert.equal(intoFuture(at(2026, 12, 19, 20, 0), now), at(2026, 12, 20, 20, 0));
  assert.equal(intoFuture(at(2026, 12, 19, 23, 0), now), at(2026, 12, 19, 23, 0));
});

test("dayOffset counts calendar days", () => {
  const now = at(2026, 12, 19, 23, 30);
  assert.equal(dayOffset(at(2026, 12, 19, 1, 0), now), 0);
  assert.equal(dayOffset(at(2026, 12, 20, 1, 0), now), 1);
  assert.equal(dayOffset(at(2027, 1, 2, 1, 0), now), 14);
  assert.equal(dayOffset(at(2026, 12, 18, 1, 0), now), -1);
});

test("clockOf reads a zero padded 24 hour clock", () => {
  assert.equal(clockOf(at(2026, 12, 19, 9, 5)), "09:05");
  assert.equal(clockOf(at(2026, 12, 19, 23, 55)), "23:55");
});

test("untilParts splits the wait", () => {
  const now = at(2026, 12, 19, 10, 0);
  assert.deepEqual(untilParts(at(2026, 12, 19, 10, 45), now), {
    minutes: 45,
    hours: 0,
    restMinutes: 45,
    days: 0,
  });
  assert.deepEqual(untilParts(at(2026, 12, 19, 12, 30), now), {
    minutes: 150,
    hours: 2,
    restMinutes: 30,
    days: 0,
  });
  assert.equal(untilParts(at(2026, 12, 21, 10, 0), now).days, 2);
  assert.equal(untilParts(at(2026, 12, 19, 9, 0), now).minutes, 0);
});

test("quickStarts only offers times ahead of now", () => {
  const morning = quickStarts(at(2026, 12, 19, 9, 0));
  assert.deepEqual(
    morning.map((item) => item.id),
    ["inOneHour", "inThreeHours", "tonight", "tomorrowMorning"],
  );
  const late = quickStarts(at(2026, 12, 19, 23, 30));
  assert.deepEqual(
    late.map((item) => item.id),
    ["inOneHour", "inThreeHours", "tomorrowMorning"],
  );
  const start = quickStarts(at(2026, 12, 19, 9, 0)).find((item) => item.id === "tonight");
  assert.equal(start.at, at(2026, 12, 19, 23, 0));
});
