import test from "node:test";
import assert from "node:assert/strict";
import { orderWithShortcuts, setShortcut } from "../src/utils/sidebar.mjs";

test("removing a shortcut preserves the saved record and can be undone", () => {
  const saved = {
    movie_1: { id: 1, media_type: "movie", addedAt: 24 },
    tv_1: { id: 1, media_type: "tv" },
  };
  const hidden = setShortcut(saved, saved.tv_1, false);
  assert.equal(hidden.tv_1.sidebarHidden, true);
  assert.equal(hidden.movie_1, saved.movie_1);
  assert.deepEqual(setShortcut(hidden, saved.tv_1, true), saved);
  assert.equal(setShortcut({}, saved.tv_1, true).tv_1, undefined);
});

test("dragging visible shortcuts preserves hidden titles and repairs partial orders", () => {
  const saved = { movie_1: {}, tv_1: { sidebarHidden: true }, movie_3: {}, tv_4: {} };
  assert.deepEqual(
    orderWithShortcuts(
      saved,
      ["movie_1", "tv_1", "old", "movie_3"],
      ["movie_3", "movie_1", "tv_4"],
    ),
    ["movie_3", "tv_1", "movie_1", "tv_4"],
  );
  assert.deepEqual(orderWithShortcuts(saved, null), Object.keys(saved));
});
