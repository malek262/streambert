import assert from "node:assert/strict";
import test from "node:test";
import {
  cueSummary,
  cuesAt,
  detectSubtitleFormat,
  parseSubtitle,
  parseTimestamp,
  shiftCues,
} from "../src/utils/subtitleCues.mjs";

test("parses SRT timestamps in both separators", () => {
  assert.equal(parseTimestamp("00:00:01,500"), 1.5);
  assert.equal(parseTimestamp("00:00:01.500"), 1.5);
  assert.equal(parseTimestamp("1:02:03,004"), 3723.004);
  assert.equal(parseTimestamp("02:03,250"), 123.25);
  assert.equal(parseTimestamp("0:00:07.45"), 7.45); // ASS centiseconds
  assert.equal(parseTimestamp("00:00:01"), 1);
  assert.equal(parseTimestamp("not a time"), null);
  assert.equal(parseTimestamp("00:75:00,000"), null);
});

test("parses an SRT file into sorted cues without markup", () => {
  const srt = [
    "\uFEFF1",
    "00:00:01,000 --> 00:00:02,500",
    "<i>Hello</i> &amp; welcome",
    "second line",
    "",
    "2",
    "00:00:03,000 --> 00:00:04,000",
    "<font color=\"#fff\">Second cue</font>",
    "",
  ].join("\r\n");

  const { format, cues } = parseSubtitle(srt);
  assert.equal(format, "srt");
  assert.equal(cues.length, 2);
  assert.deepEqual(cues[0], {
    start: 1,
    end: 2.5,
    text: "Hello & welcome\nsecond line",
    top: false,
  });
  assert.equal(cues[1].text, "Second cue");
});

test("parses SRT files that have no blank line between cues", () => {
  const srt = [
    "1",
    "00:00:01,000 --> 00:00:02,000",
    "First",
    "2",
    "00:00:03,000 --> 00:00:04,000",
    "Second",
  ].join("\n");

  const { cues } = parseSubtitle(srt);
  assert.deepEqual(
    cues.map((cue) => cue.text),
    ["First", "Second"],
  );
});

test("parses WebVTT and keeps top-positioned cues", () => {
  const vtt = [
    "WEBVTT",
    "",
    "NOTE this is a comment",
    "",
    "intro",
    "00:00:00.000 --> 00:00:02.000 line:-1",
    "<v Narrator>Top line</v>",
    "",
    "00:00:02.000 --> 00:00:04.000 align:center",
    "Bottom line",
    "",
  ].join("\n");

  const { format, cues } = parseSubtitle(vtt);
  assert.equal(format, "vtt");
  assert.equal(cues.length, 2);
  assert.equal(cues[0].text, "Top line");
  assert.equal(cues[0].top, true);
  assert.equal(cues[1].top, false);
});

test("parses ASS dialogue lines, commas in text and \\an8", () => {
  const ass = [
    "[Script Info]",
    "Title: sample",
    "",
    "[Events]",
    "Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text",
    "Dialogue: 0,0:00:01.00,0:00:03.00,Default,,0,0,0,,{\\an8}Top, with a comma",
    "Dialogue: 0,0:00:03.50,0:00:05.00,Default,,0,0,0,,{\\i1}Bottom\\Nsecond line{\\i0}",
    "Comment: 0,0:00:06.00,0:00:07.00,Default,,0,0,0,,ignored",
  ].join("\n");

  const { format, cues } = parseSubtitle(ass);
  assert.equal(format, "ass");
  assert.equal(cues.length, 2);
  assert.deepEqual(cues[0], {
    start: 1,
    end: 3,
    text: "Top, with a comma",
    top: true,
  });
  assert.equal(cues[1].text, "Bottom\nsecond line");
  assert.equal(cues[1].top, false);
});

test("detects the format from content", () => {
  assert.equal(detectSubtitleFormat("WEBVTT\n\n00:00.000 --> 00:01.000\nx"), "vtt");
  assert.equal(detectSubtitleFormat("[Events]\nDialogue: 0,0:00:01.00"), "ass");
  assert.equal(
    detectSubtitleFormat("1\n00:00:01,000 --> 00:00:02,000\nx"),
    "srt",
  );
});

test("drops broken cues and sorts by start time", () => {
  const srt = [
    "00:00:05,000 --> 00:00:06,000",
    "later",
    "",
    "00:00:01,000 --> 00:00:00,500",
    "reversed",
    "",
    "00:00:02,000 --> 00:00:03,000",
    "earlier",
    "",
  ].join("\n");

  const { cues } = parseSubtitle(srt);
  assert.deepEqual(
    cues.map((cue) => cue.text),
    ["earlier", "later"],
  );
});

test("finds the cues active at a time", () => {
  const cues = [
    { start: 0, end: 2, text: "a", top: false },
    { start: 1, end: 3, text: "b", top: false },
    { start: 5, end: 6, text: "c", top: false },
  ];
  assert.deepEqual(
    cuesAt(cues, 1.5).map((cue) => cue.text),
    ["a", "b"],
  );
  assert.deepEqual(cuesAt(cues, 4), []);
  assert.deepEqual(
    cuesAt(cues, 5.5).map((cue) => cue.text),
    ["c"],
  );
  assert.deepEqual(cuesAt(cues, 6), []);
  assert.deepEqual(cuesAt([], 1), []);
  assert.deepEqual(cuesAt(cues, Number.NaN), []);
});

test("shifts cues and clamps at zero", () => {
  const cues = [{ start: 1, end: 2, text: "a", top: false }];
  assert.deepEqual(shiftCues(cues, -2), [
    { start: 0, end: 0, text: "a", top: false },
  ]);
  assert.deepEqual(shiftCues(cues, 1), [
    { start: 2, end: 3, text: "a", top: false },
  ]);
  assert.equal(shiftCues(cues, 0), cues);
});

test("summarises a cue list", () => {
  const cues = [
    { start: 1, end: 2, text: "a", top: false },
    { start: 3, end: 4, text: "b", top: false },
  ];
  assert.deepEqual(cueSummary(cues), { count: 2, firstStart: 1, lastEnd: 4 });
  assert.deepEqual(cueSummary(null), {
    count: 0,
    firstStart: null,
    lastEnd: null,
  });
});
