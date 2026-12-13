import test from "node:test";
import assert from "node:assert/strict";
import { calendarMonth, cardGenres, rangeFill } from "../src/utils/visualControls.mjs";

test("calendar uses local civil dates and locale week starts across a leap year", () => {
  const feb = calendarMonth(2024, 1, 1);
  assert.equal(feb[3], "2024-02-01");
  assert.equal(feb.at(-1), "2024-02-29");
  assert.equal(calendarMonth(2025, 1, 0).at(-1), "2025-02-28");
  assert.equal(calendarMonth(2026, 11, 0)[2], "2026-12-01");
  assert.equal(calendarMonth(2027, 0, 0)[5], "2027-01-01");
});

test("card genre labels accept localized details, TMDB ids and MDBList names", () => {
  assert.deepEqual(
    cardGenres({ genres: [{ id: 18, name: "Drama" }], genre_ids: [18, 35, 80] }),
    ["Drama", "Comedy"],
  );
  assert.deepEqual(
    cardGenres({ genres: [{ id: 35, name: "Komödie" }], genre_ids: [35, 10749] }),
    ["Komödie", "Romance"],
  );
  assert.deepEqual(cardGenres({ genre_ids: ["Crime", "crime", "Mystery"] }), [
    "Crime",
    "Mystery",
  ]);
  assert.deepEqual(cardGenres({ media_type: "tv", genre_ids: [10765, 99999] }), [
    "Sci-Fi & Fantasy",
  ]);
  assert.deepEqual(cardGenres({}), []);
});

test("a slider never paints beyond its track, including short media", () => {
  assert.equal(rangeFill(1.5, 1, 3), "25%");
  assert.equal(rangeFill(400, 0, 300), "100%");
  assert.equal(rangeFill(-1, 0, 300), "0%");
  assert.equal(rangeFill(1, 0, 0), "0%");
});
