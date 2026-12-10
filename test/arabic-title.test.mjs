import assert from "node:assert/strict";
import test from "node:test";
import {
  arabicOrdinalWord,
  decodeMaybeBase64,
  diceScore,
  extractYear,
  isTruncatedStreamUrl,
  normalizeArabicTitle,
  parseArabicOrdinal,
  parseEpisodeNumber,
  parseSeasonLabel,
  parseTitleParts,
  slugToText,
  toAsciiDigits,
} from "../src/ipc/arabicTitle.js";

test("normalises Arabic titles: diacritics, alef/ta-marbuta/ya, noise, markers", () => {
  assert.equal(normalizeArabicTitle("فيلم Oppenheimer 2023 مترجم"), "oppenheimer");
  assert.equal(normalizeArabicTitle("مُشَاهَدَةُ مسلسل باب الحارة"), "باب الحاره");
  assert.equal(normalizeArabicTitle("مسلسل The Institute الموسم الثاني – الحلقة 4"), "institute");
  assert.equal(normalizeArabicTitle("إبراهيم"), "ابراهيم");
  assert.equal(normalizeArabicTitle("قصة عشق"), "قصه عشق");
  assert.equal(normalizeArabicTitle(""), "");
});

test("converts Arabic-Indic and Persian digits", () => {
  assert.equal(toAsciiDigits("الحلقة ٣١"), "الحلقة 31");
  assert.equal(toAsciiDigits("۱۲۳"), "123");
});

test("parses season labels from labels, slugs and Latin forms", () => {
  assert.equal(parseSeasonLabel("موسم 2"), 2);
  assert.equal(parseSeasonLabel("الموسم التاسع"), 9);
  assert.equal(parseSeasonLabel("الموسم الأول"), 1);
  assert.equal(parseSeasonLabel("الموسم-الثالث-عشر"), 13);
  assert.equal(parseSeasonLabel("الموسم الحادي والعشرون"), 21);
  assert.equal(parseSeasonLabel("season 3"), 3);
  assert.equal(parseSeasonLabel("S02"), 2);
  assert.equal(parseSeasonLabel("باب الحارة"), null);
});

test("parses episode numbers from every provider shape", () => {
  assert.equal(parseEpisodeNumber("الحلقة 31"), 31);
  assert.equal(parseEpisodeNumber("حلقة 10"), 10);
  assert.equal(parseEpisodeNumber("EP 8"), 8);
  assert.equal(parseEpisodeNumber("Ep#1"), 1);
  assert.equal(parseEpisodeNumber("-الحلقة-4"), 4);
  assert.equal(parseEpisodeNumber("E04"), 4);
  assert.equal(parseEpisodeNumber("الحلقة الحادية والثلاثون"), 31);
  assert.equal(parseEpisodeNumber("الحلقة الثالثة"), 3);
  assert.equal(parseEpisodeNumber("باب الحارة"), null);
});

test("parses Arabic ordinal phrases", () => {
  assert.equal(parseArabicOrdinal("التاسع"), 9);
  assert.equal(parseArabicOrdinal("الأولى"), 1);
  assert.equal(parseArabicOrdinal("الثالث عشر"), 13);
  assert.equal(parseArabicOrdinal("الحادي والعشرون"), 21);
  assert.equal(parseArabicOrdinal("الثاني والثلاثون"), 32);
  assert.equal(parseArabicOrdinal("العشرون"), 20);
  assert.equal(parseArabicOrdinal("بلا"), null);
});

test("splits provider titles into base, season, episode and year", () => {
  const movie = parseTitleParts("فيلم Oppenheimer 2023 مترجم");
  assert.equal(movie.base, "oppenheimer");
  assert.equal(movie.year, 2023);
  assert.equal(movie.isMovie, true);

  const episode = parseTitleParts("مسلسل The Institute الموسم الثاني – الحلقة 4");
  assert.equal(episode.season, 2);
  assert.equal(episode.episode, 4);
  assert.equal(episode.isMovie, false);
  assert.equal(episode.base, "institute");

  assert.equal(extractYear("فيلم Clayface 2026 مترجم"), 2026);
  assert.equal(extractYear("باب الحارة"), null);
});

test("scores title similarity with Dice bigrams", () => {
  assert.equal(diceScore("باب الحارة", "باب الحاره"), 1);
  assert.ok(diceScore("The Institute", "Institute") > 0.6);
  assert.ok(diceScore("باب الحارة", "الأسطورة") < 0.3);
  assert.equal(diceScore("", "x"), 0);
});

test("decodes base64 URLs including Wecima's stripped aHR0c prefix", () => {
  assert.equal(
    decodeMaybeBase64("aHR0cHM6Ly93d3cudmlkbG8udXMvZW1iZWQtMGptb2Z2cnNtang2Lmh0bWw="),
    "https://www.vidlo.us/embed-0jmofvrsmjx6.html",
  );
  // Wecima strips the leading "aHR0c" ("http"), which breaks a naive decode
  assert.equal(
    decodeMaybeBase64("HM6Ly93d3cudmlka2luZy5uZXQvZW1iZWQvbW92aWUvOTYxMw=="),
    "https://www.vidking.net/embed/movie/9613",
  );
  assert.equal(decodeMaybeBase64("https://already.a/url.mp4"), "https://already.a/url.mp4");
  assert.equal(decodeMaybeBase64("not-base64-at-all"), null);
  assert.equal(decodeMaybeBase64(""), null);
});

test("flags truncated stream URLs", () => {
  assert.equal(isTruncatedStreamUrl("https://vid6.0"), true);
  assert.equal(isTruncatedStreamUrl("https://vid5.ujeklsj.site/Show/01.mp4"), false);
  assert.equal(isTruncatedStreamUrl("https://host/playlist.m3u8?t=1"), false);
  assert.equal(isTruncatedStreamUrl(""), true);
});

test("turns slugs into readable text", () => {
  assert.equal(slugToText("الحلقة-4"), "الحلقة 4");
  assert.equal(
    slugToText("%d9%81%d9%8a%d9%84%d9%85-spider-man"),
    "فيلم spider man",
  );
});

test("reads season and episode from a URL slug", () => {
  const parts = parseTitleParts(
    "الحلقة 4",
    "https://shahied-4u.net/episode/مسلسل-the-institute-الموسم-الثاني-الحلقة-4-مترجمة",
  );
  assert.equal(parts.season, 2);
  assert.equal(parts.episode, 4);

  // the visible title wins when it is explicit
  const explicit = parseTitleParts(
    "مسلسل The Institute الموسم الأول – الحلقة 2",
    "https://shahied-4u.net/episode/مسلسل-the-institute-الموسم-الثاني-الحلقة-9",
  );
  assert.equal(explicit.season, 1);
  assert.equal(explicit.episode, 2);

  // a URL without markers changes nothing
  const plain = parseTitleParts("باب الحارة الموسم الثالث عشر", "https://akwam.ss/series/4136/x");
  assert.equal(plain.season, 13);
  assert.equal(plain.episode, null);
});

// ── Audit fixes ─────────────────────────────────────────────────────────────

test("a title that is only a year keeps its digits", () => {
  // M1: "1917" used to normalise to "" and was hard-rejected by the matcher
  assert.equal(normalizeArabicTitle("1917"), "1917");
  assert.equal(normalizeArabicTitle("2012"), "2012");
  assert.equal(normalizeArabicTitle("1984"), "1984");
  assert.equal(normalizeArabicTitle("2046"), "2046");
  assert.equal(normalizeArabicTitle("فيلم 1917"), "1917");
  // a year next to a real title is still noise
  assert.equal(normalizeArabicTitle("فيلم Oppenheimer 2023 مترجم"), "oppenheimer");

  const parts = parseTitleParts("فيلم 1917");
  assert.equal(parts.base, "1917");
  // the number is the title, not a release year
  assert.equal(parts.year, null);
});

test("an episode number can be a bare number", () => {
  // M2: episode-grid anchors are labelled "8" and used to be dropped
  assert.equal(parseEpisodeNumber("8"), 8);
  assert.equal(parseEpisodeNumber("31"), 31);
  assert.equal(parseEpisodeNumber(" 12 "), 12);
  // a bare four-digit 19xx/20xx value is a year, not an episode
  assert.equal(parseEpisodeNumber("2023"), null);
  assert.equal(parseEpisodeNumber("1999"), null);
  // the explicit forms keep working
  assert.equal(parseEpisodeNumber("الحلقة 31"), 31);
  assert.equal(parseEpisodeNumber("EP 8"), 8);
  assert.equal(parseEpisodeNumber("nothing here"), null);
});

test("proclitics and the definite article on noise words are stripped", () => {
  // M8: "لمسلسل Modern Love Hyderabad" used to survive normalisation
  assert.equal(
    normalizeArabicTitle("مشاهدة لمسلسل Modern Love Hyderabad"),
    "modern love hyderabad",
  );
  assert.equal(normalizeArabicTitle("المسلسل الكبير"), "الكبير");
  assert.equal(normalizeArabicTitle("بفيلم Oppenheimer"), "oppenheimer");
});

test("reads a season or episode code written with a space", () => {
  // AlooyTV labels its season blocks "s12" and "s 13"
  assert.equal(parseSeasonLabel("s12"), 12);
  assert.equal(parseSeasonLabel("s 13"), 13);
  assert.equal(parseSeasonLabel("S 02"), 2);
  assert.equal(parseEpisodeNumber("e 5"), 5);
  assert.equal(parseEpisodeNumber("E05"), 5);
});

test("writes the Arabic ordinal a season query needs", () => {
  assert.equal(arabicOrdinalWord(1), "الأول");
  assert.equal(arabicOrdinalWord(4), "الرابع");
  assert.equal(arabicOrdinalWord(10), "العاشر");
  assert.equal(arabicOrdinalWord(13), "الثالث عشر");
  assert.equal(arabicOrdinalWord(25), "25");
  assert.equal(arabicOrdinalWord(0), null);
  assert.equal(arabicOrdinalWord("x"), null);
});
