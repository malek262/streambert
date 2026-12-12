import assert from "node:assert/strict";
import test from "node:test";
import { mergeImdbFirst } from "../src/utils/imdbSimilar.mjs";

const movie = (id) => ({ id, media_type: "movie" });
const show = (id) => ({ id, media_type: "tv" });

test("IMDb comes first and TMDB fills the tail", () => {
  const merged = mergeImdbFirst([movie(1), movie(2)], [movie(3), movie(4)]);
  assert.deepEqual(merged.map((item) => item.id), [1, 2, 3, 4]);
});

test("a title both sources return is kept once, at its IMDb position", () => {
  const merged = mergeImdbFirst([movie(1), movie(2)], [movie(2), movie(3)]);
  assert.deepEqual(merged.map((item) => item.id), [1, 2, 3]);
});

test("the same id in two media types is not a duplicate", () => {
  const merged = mergeImdbFirst([movie(7)], [show(7)]);
  assert.equal(merged.length, 2);
});

test("the limit is respected", () => {
  const merged = mergeImdbFirst([movie(1), movie(2), movie(3)], [movie(4)], { limit: 2 });
  assert.deepEqual(merged.map((item) => item.id), [1, 2]);
});

test("malformed entries and missing lists are ignored", () => {
  assert.deepEqual(mergeImdbFirst(null, undefined), []);
  assert.deepEqual(mergeImdbFirst([{}, null, { id: "x" }], []), []);
  assert.deepEqual(mergeImdbFirst([movie(1)], null).map((item) => item.id), [1]);
});
