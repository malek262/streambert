import test from "node:test";
import assert from "node:assert/strict";
import { pickBackdrop } from "../src/utils/backdrop.mjs";

test("keeps TMDB's own backdrop when it carries no text", () => {
  const backdrops = [
    { file_path: "/default.jpg", iso_639_1: null, vote_average: 5.4, width: 1920 },
    { file_path: "/other.jpg", iso_639_1: null, vote_average: 5.6, width: 3840 },
  ];
  assert.equal(pickBackdrop("/default.jpg", backdrops), "/default.jpg");
});

test("swaps a localised backdrop for the best textless one", () => {
  const backdrops = [
    { file_path: "/default.jpg", iso_639_1: "ar", vote_average: 5.9, width: 1920 },
    { file_path: "/a.jpg", iso_639_1: null, vote_average: 5.2, vote_count: 3, width: 1920 },
    { file_path: "/b.jpg", iso_639_1: null, vote_average: 5.8, vote_count: 9, width: 3840 },
    { file_path: "/c.jpg", iso_639_1: "en", vote_average: 6.1, width: 1920 },
  ];
  assert.equal(pickBackdrop("/default.jpg", backdrops), "/b.jpg");
});

test("falls back to the default when no still is textless", () => {
  const backdrops = [
    { file_path: "/default.jpg", iso_639_1: "en", vote_average: 5 },
    { file_path: "/other.jpg", iso_639_1: "de", vote_average: 7 },
  ];
  assert.equal(pickBackdrop("/default.jpg", backdrops), "/default.jpg");
});

test("survives missing data", () => {
  assert.equal(pickBackdrop("/default.jpg", []), "/default.jpg");
  assert.equal(pickBackdrop("/default.jpg", undefined), "/default.jpg");
  assert.equal(pickBackdrop(null, []), null);
  assert.equal(pickBackdrop(null, [{ file_path: "/only.jpg" }]), "/only.jpg");
  assert.equal(pickBackdrop("/default.jpg", [{}, null]), "/default.jpg");
});
