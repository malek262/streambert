import assert from "node:assert/strict";
import test from "node:test";
import {
  buildQueryTitles,
  dedupeCandidates,
  pickBestCandidate,
  scoreCandidate,
} from "../src/utils/arabicMatch.mjs";

const CANDIDATES = [
  { title: "فيلم Oppenheimer 2023 مترجم", url: "a" },
  { title: "فيلم Interstellar 2014 مترجم", url: "b" },
  { title: "فيلم Oppenheimer 2023 مترجم نسخة ثانية", url: "c" },
];

test("builds ordered query titles with year variants last", () => {
  assert.deepEqual(
    buildQueryTitles({ title: "Oppenheimer", originalTitle: "أوبنهايمر", year: 2023 }),
    ["أوبنهايمر", "Oppenheimer", "أوبنهايمر 2023", "Oppenheimer 2023"],
  );
  assert.deepEqual(buildQueryTitles({ title: "Bab Al Hara" }), ["Bab Al Hara"]);
  assert.deepEqual(buildQueryTitles({}), []);
});

test("scores candidates with year and media-type weighting", () => {
  const good = scoreCandidate("Oppenheimer", CANDIDATES[0], {
    type: "movie",
    year: 2023,
  });
  const wrongYear = scoreCandidate("Oppenheimer", CANDIDATES[0], {
    type: "movie",
    year: 2020,
  });
  assert.ok(good.score > wrongYear.score);

  const series = scoreCandidate("The Institute", { title: "مسلسل The Institute الموسم الثاني – الحلقة 4" }, {
    type: "tv",
    season: 2,
    episode: 4,
  });
  const wrongEpisode = scoreCandidate("The Institute", { title: "مسلسل The Institute الموسم الثاني – الحلقة 9" }, {
    type: "tv",
    season: 2,
    episode: 4,
  });
  assert.ok(series.score > wrongEpisode.score);
});

test("picks the best candidate and rejects unrelated results", () => {
  const picked = pickBestCandidate(CANDIDATES, ["Oppenheimer"], {
    type: "movie",
    year: 2023,
  });
  assert.equal(picked.best?.url, "a");
  assert.equal(picked.ambiguous, false);

  const none = pickBestCandidate(CANDIDATES, ["باب الحارة"], { type: "movie" });
  assert.equal(none.best, null);
  assert.equal(none.reason, "no-match");
});

test("reports ambiguity between two different titles", () => {
  const ambiguous = pickBestCandidate(
    [
      { title: "فيلم The Thing 2011 مترجم", url: "a" },
      { title: "فيلم The Thing 1982 مترجم", url: "b" },
    ],
    ["The Thing"],
    { type: "movie" },
  );
  assert.equal(ambiguous.best, null);
  assert.equal(ambiguous.ambiguous, true);
  assert.equal(ambiguous.reason, "ambiguous");
});

test("does not treat episodes of one series as ambiguous", () => {
  const picked = pickBestCandidate(
    [
      { title: "مسلسل The Institute الموسم الثاني – الحلقة 4", url: "a" },
      { title: "مسلسل The Institute الموسم الثاني – الحلقة 3", url: "b" },
    ],
    ["The Institute"],
    { type: "tv", season: 2, episode: 4, groupByBase: true },
  );
  assert.equal(picked.best?.url, "a");
  assert.equal(picked.ambiguous, false);
});

test("dedupes provider results", () => {
  assert.deepEqual(
    dedupeCandidates([
      { url: "a", title: "x" },
      { url: "a", title: "x" },
      { url: "b", title: "y" },
    ]),
    [
      { url: "a", title: "x" },
      { url: "b", title: "y" },
    ],
  );
});
