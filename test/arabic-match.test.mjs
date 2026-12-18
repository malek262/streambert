import assert from "node:assert/strict";
import test from "node:test";
import {
  MATCH_THRESHOLD,
  buildBareQueryTitles,
  buildQueryTitles,
  dedupeCandidates,
  pickBestCandidate,
  scoreCandidate,
  tokenDice,
} from "../src/ipc/arabicMatch.js";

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

test("rejects unrelated Arabic titles that share common bigrams", () => {
  // "جزيرة الضباب" scored 0.50 against "باب الحارة" on bigrams alone (ال / اب /
  // با / ره) and used to be played as if it were the right series.
  for (const title of ["جزيرة الضباب", "لعبة الحبار 2", "شباب البومب 11"]) {
    const result = scoreCandidate("باب الحارة", { title }, { type: "tv" });
    assert.ok(result.score < MATCH_THRESHOLD, `${title} scored ${result.score}`);
  }
  const picked = pickBestCandidate(
    [
      { title: "جزيرة الضباب", url: "a" },
      { title: "لعبة الحبار 2", url: "b" },
      { title: "باب الحارة الموسم الثالث عشر", url: "c" },
    ],
    ["باب الحارة"],
    { type: "tv", groupByBase: true },
  );
  assert.equal(picked.best?.url, "c");
});

test("never selects the wrong kind of item or the wrong episode", () => {
  // a movie on a series page
  const movieOnTv = scoreCandidate(
    "Oppenheimer",
    { title: "فيلم Oppenheimer 2023 مترجم" },
    { type: "tv" },
  );
  assert.equal(movieOnTv.rejected, "type");

  // an episode page on a movie page
  const episodeOnMovie = scoreCandidate(
    "The Institute",
    { title: "مسلسل The Institute الموسم الثاني – الحلقة 4" },
    { type: "movie" },
  );
  assert.equal(episodeOnMovie.rejected, "type");

  // a known episode that contradicts the request
  const wrongEpisode = scoreCandidate(
    "The Institute",
    { title: "مسلسل The Institute الموسم الثاني – الحلقة 4" },
    { type: "tv", season: 2, episode: 1 },
  );
  assert.equal(wrongEpisode.rejected, "episode");

  const wrongSeason = scoreCandidate(
    "The Institute",
    { title: "مسلسل The Institute الموسم الثاني – الحلقة 1" },
    { type: "tv", season: 1, episode: 1 },
  );
  assert.equal(wrongSeason.rejected, "season");

  // rejected candidates are not even offered to the user
  const picked = pickBestCandidate(
    [
      { title: "مسلسل The Institute الموسم الثاني – الحلقة 4", url: "a" },
      { title: "مسلسل The Institute الموسم الثاني – الحلقة 1", url: "b" },
    ],
    ["The Institute"],
    { type: "tv", season: 2, episode: 1, groupByBase: true },
  );
  assert.equal(picked.best?.url, "b");
  assert.equal(picked.ranked.length, 1);
});

test("reads season and episode from the URL slug when the title is vague", () => {
  const picked = pickBestCandidate(
    [
      {
        title: "الحلقة 4",
        url: "https://shahied-4u.net/episode/مسلسل-the-institute-الموسم-الثاني-الحلقة-4",
      },
      {
        title: "الحلقة 1",
        url: "https://shahied-4u.net/episode/مسلسل-the-institute-الموسم-الأول-الحلقة-1",
      },
    ],
    ["The Institute"],
    { type: "tv", season: 2, episode: 4, groupByBase: true },
  );
  // the second entry is rejected on season, the first is accepted
  assert.equal(picked.ranked.length, 1);
  assert.equal(picked.best?.title, "الحلقة 4");
});

test("weights word overlap over bigram noise", () => {
  assert.equal(tokenDice("باب الحاره", "باب الحاره"), 1);
  assert.equal(tokenDice("باب الحاره", "جزيره الضباب"), 0);
  assert.ok(tokenDice("institute", "اجنبي institute") > 0.6);
});

// ── Audit fixes ─────────────────────────────────────────────────────────────

test("a season/episode-qualified query is an addition, never a replacement", () => {
  assert.deepEqual(
    buildQueryTitles({
      title: "Breaking Bad",
      originalTitle: "Breaking Bad",
      year: 2008,
      season: 1,
      episode: 1,
    }),
    [
      "Breaking Bad",
      "Breaking Bad 2008",
      "Breaking Bad الموسم الأول الحلقة 1",
    ],
  );
  // movies never get one
  assert.deepEqual(buildQueryTitles({ title: "Oppenheimer", year: 2023 }), [
    "Oppenheimer",
    "Oppenheimer 2023",
  ]);
  // AND-style providers receive the bare titles only
  assert.deepEqual(
    buildBareQueryTitles({
      title: "الهيبة",
      originalTitle: "Al Hayba",
      year: 2017,
      season: 4,
      episode: 1,
    }),
    ["Al Hayba", "الهيبة"],
  );
});

test("a year-only title is scored, not rejected", () => {
  const result = scoreCandidate("1917", { title: "فيلم 1917" }, { type: "movie" });
  assert.equal(result.rejected, undefined);
  assert.ok(result.score >= MATCH_THRESHOLD, `score ${result.score}`);
});

test("the provider's own year field counts when the title carries none", () => {
  const withField = scoreCandidate(
    "Oppenheimer",
    { title: "مشاهدة فيلم Oppenheimer مترجم", year: 2023 },
    { type: "movie", year: 2023 },
  );
  const wrongField = scoreCandidate(
    "Oppenheimer",
    { title: "مشاهدة فيلم Oppenheimer مترجم", year: 2019 },
    { type: "movie", year: 2023 },
  );
  assert.ok(withField.score > wrongField.score);
});

test("alternative titles are searched bare and never outrank the asked title", () => {
  assert.deepEqual(
    buildQueryTitles({
      title: "The Boys",
      originalTitle: "The Boys",
      altTitles: ["الرفاق", "The Boys"],
      year: 2019,
      season: 1,
      episode: 1,
    }),
    [
      "The Boys",
      "الرفاق",
      "The Boys 2019",
      "The Boys الموسم الأول الحلقة 1",
    ],
  );
  assert.deepEqual(
    buildBareQueryTitles({ title: "The Boys", altTitles: ["الرفاق"] }),
    ["The Boys", "الرفاق"],
  );

  const candidates = [
    { title: "The Boys الموسم الاول", url: "a" },
    { title: "مسلسل الرفاق الموسم الاول", url: "b" },
  ];
  // Without the rule the Arabic name ties with the asked title and the viewer
  // is asked to choose; with it the asked title decides.
  const plain = pickBestCandidate(candidates, ["The Boys", "الرفاق"], { type: "tv" });
  assert.equal(plain.ambiguous, true);

  const primary = pickBestCandidate(candidates, ["The Boys", "الرفاق"], {
    type: "tv",
    primaryCount: 1,
  });
  assert.equal(primary.best?.url, "a");

  // The provider's own name answers only when the asked title is not there.
  const onlyArabic = pickBestCandidate(
    [{ title: "مسلسل الرفاق الموسم الاول", url: "b" }],
    ["The Boys", "الرفاق"],
    { type: "tv", primaryCount: 1 },
  );
  assert.equal(onlyArabic.best?.url, "b");
});

test("a title that covers the query beats one that is only a fragment of it", () => {
  // Shahid4u returns the unrelated "Creature" next to the real title; its short
  // name is contained in the query and scored just as high as the full title.
  const picked = pickBestCandidate(
    [
      { title: "مسلسل Creature الموسم الاول الحلقة 1", url: "a" },
      { title: "مسلسل مخلوق جيونغسونغ Gyeongseong Creature الحلقة 1 مترجمة", url: "b" },
      { title: "مسلسل Creature Commandos الموسم الاول الحلقة 1 مترجمة", url: "c" },
    ],
    ["Gyeongseong Creature", "مخلوق جيونغسونغ"],
    { type: "tv", season: 1, episode: 1, groupByBase: true },
  );
  assert.equal(picked.best?.url, "b");
  assert.equal(picked.ambiguous, false);

  // Two full titles of different shows stay ambiguous.
  const ambiguous = pickBestCandidate(
    [
      { title: "فيلم The Thing 2011 مترجم", url: "a" },
      { title: "فيلم The Thing 1982 مترجم", url: "b" },
    ],
    ["The Thing"],
    { type: "movie" },
  );
  assert.equal(ambiguous.ambiguous, true);
});
