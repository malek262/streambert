import assert from "node:assert/strict";
import test from "node:test";
import zlib from "node:zlib";
import {
  SUBTITLE_EXTS,
  decodeSubtitleBytes,
  episodeMarkers,
  extractSubtitleFromZip,
  isJunkEntry,
  listZipEntries,
  selectSubtitleEntry,
} from "../src/ipc/subtitleArchive.js";
import {
  isRtlLanguage,
  rankSubtitles,
  scoreSubtitle,
  subtitleBadges,
} from "../src/utils/subtitleRank.mjs";

// ── A minimal ZIP writer, so the fixtures are real archives ──────────────────
function buildZip(files) {
  const locals = [];
  const centrals = [];
  let offset = 0;
  for (const { name, data, compression = 8 } of files) {
    const nameBuf = Buffer.from(name, "utf8");
    const raw = Buffer.from(data);
    const payload = compression === 8 ? zlib.deflateRawSync(raw) : raw;
    const crc = zlib.crc32 ? zlib.crc32(raw) : 0;

    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(0, 6);
    local.writeUInt16LE(compression, 8);
    local.writeUInt32LE(crc, 14);
    local.writeUInt32LE(payload.length, 18);
    local.writeUInt32LE(raw.length, 22);
    local.writeUInt16LE(nameBuf.length, 26);
    local.writeUInt16LE(0, 28);
    locals.push(local, nameBuf, payload);

    const central = Buffer.alloc(46);
    central.writeUInt32LE(0x02014b50, 0);
    central.writeUInt16LE(20, 4);
    central.writeUInt16LE(20, 6);
    central.writeUInt16LE(0, 8);
    central.writeUInt16LE(compression, 10);
    central.writeUInt32LE(crc, 16);
    central.writeUInt32LE(payload.length, 20);
    central.writeUInt32LE(raw.length, 24);
    central.writeUInt16LE(nameBuf.length, 28);
    central.writeUInt16LE(0, 30);
    central.writeUInt16LE(0, 32);
    central.writeUInt32LE(offset, 42);
    centrals.push(central, nameBuf);

    offset += local.length + nameBuf.length + payload.length;
  }
  const centralBuf = Buffer.concat(centrals);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(files.length, 8);
  eocd.writeUInt16LE(files.length, 10);
  eocd.writeUInt32LE(centralBuf.length, 12);
  eocd.writeUInt32LE(offset, 16);
  return Buffer.concat([...locals, centralBuf, eocd]);
}

// ── Ranking ──────────────────────────────────────────────────────────────────

const row = (overrides) => ({
  file_id: "x",
  file_name: "Show.S01E01.srt",
  language: "en",
  download_count: 0,
  hearing_impaired: false,
  ai_translated: false,
  machine_translated: false,
  ...overrides,
});

test("machine and AI translations are dropped by default", () => {
  const results = [
    row({ file_id: "human", download_count: 10 }),
    row({ file_id: "ai", ai_translated: true, download_count: 9999 }),
    row({ file_id: "mt", machine_translated: true, download_count: 9999 }),
  ];
  assert.deepEqual(
    rankSubtitles(results).map((r) => r.file_id),
    ["human"],
  );
  assert.equal(rankSubtitles(results, { excludeMachine: false }).length, 3);
});

test("image subtitles are never offered", () => {
  assert.equal(scoreSubtitle(row({ file_name: "Show.S01E01.sub" })), null);
  assert.equal(scoreSubtitle(row({ format: "sup" })), null);
  assert.equal(scoreSubtitle(row({ file_name: "Show.S01E01.idx" })), null);
});

test("downloads, provider match score and flags order the list", () => {
  const results = [
    row({ file_id: "few", download_count: 3 }),
    row({ file_id: "many", download_count: 48000 }),
    row({ file_id: "bad-timing", download_count: 48000, quality_flags: ["bad_timing"] }),
    row({ file_id: "hi", download_count: 48000, hearing_impaired: true }),
    row({ file_id: "matched", download_count: 10, match_score: 100 }),
  ];
  const order = rankSubtitles(results).map((r) => r.file_id);
  assert.equal(order[0], "matched");
  assert.ok(order.indexOf("many") < order.indexOf("few"));
  assert.ok(order.indexOf("many") < order.indexOf("hi"));
  assert.ok(order.indexOf("many") < order.indexOf("bad-timing"));
});

test("hearing-impaired rows move up when the viewer wants them", () => {
  const results = [
    row({ file_id: "plain", download_count: 100 }),
    row({ file_id: "hi", download_count: 100, hearing_impaired: true }),
  ];
  assert.equal(rankSubtitles(results)[0].file_id, "plain");
  assert.equal(
    rankSubtitles(results, { wantHearingImpaired: true })[0].file_id,
    "hi",
  );
});

test("ranking is stable for equal rows and tolerates junk input", () => {
  const results = [row({ file_id: "a" }), row({ file_id: "b" }), null, "x"];
  assert.deepEqual(
    rankSubtitles(results).map((r) => r.file_id),
    ["a", "b"],
  );
  assert.deepEqual(rankSubtitles(null), []);
});

test("badges and RTL detection", () => {
  assert.deepEqual(
    subtitleBadges(
      row({ ai_translated: true, hearing_impaired: true, quality_flags: ["overlapping_cues"] }),
    ),
    ["ai", "hi", "timing"],
  );
  assert.deepEqual(subtitleBadges(row()), []);
  assert.equal(isRtlLanguage("ar"), true);
  assert.equal(isRtlLanguage("ar-EG"), true);
  assert.equal(isRtlLanguage("en"), false);
  assert.equal(isRtlLanguage(""), false);
});

// ── Archive ──────────────────────────────────────────────────────────────────

test("episode markers are read from every common naming style", () => {
  assert.deepEqual(episodeMarkers("Show.S01E02.1080p.srt"), [
    { season: 1, episode: 2 },
  ]);
  assert.deepEqual(episodeMarkers("show.1x02.srt"), [{ season: 1, episode: 2 }]);
  assert.deepEqual(episodeMarkers("Show E02.srt"), [{ season: null, episode: 2 }]);
  assert.deepEqual(episodeMarkers("Show.ep02.srt"), [{ season: null, episode: 2 }]);
  assert.deepEqual(episodeMarkers("Show.S01E02E03.srt"), [
    { season: 1, episode: 2 },
    { season: 1, episode: 3 },
  ]);
  assert.deepEqual(episodeMarkers("Show.1080p.WEB-DL.srt"), []);
});

test("junk entries are recognised", () => {
  assert.equal(isJunkEntry("__MACOSX/._Show.S01E01.srt"), true);
  assert.equal(isJunkEntry("Season 1/"), true);
  assert.equal(isJunkEntry("._Show.S01E01.srt"), true);
  assert.equal(isJunkEntry("Show.S01E01.srt"), false);
});

test("the requested episode is picked out of a season pack", () => {
  const zip = buildZip([
    { name: "__MACOSX/._Show.S01E01.srt", data: Buffer.from("junk") },
    { name: "Show.S01E01.1080p.srt", data: Buffer.from("one") },
    { name: "Show.S01E02.1080p.srt", data: Buffer.from("two") },
    { name: "Show.S01E03.1080p.ass", data: Buffer.from("three") },
  ]);

  assert.equal(listZipEntries(zip).length, 4);

  const second = extractSubtitleFromZip(zip, { season: 1, episode: 2 });
  assert.equal(second.name, "Show.S01E02.1080p.srt");
  assert.equal(second.data.toString("utf8"), "two");

  const third = extractSubtitleFromZip(zip, { season: 1, episode: 3 });
  assert.equal(third.name, "Show.S01E03.1080p.ass");

  // An episode the pack does not contain must not fall back to another one.
  assert.equal(extractSubtitleFromZip(zip, { season: 1, episode: 9 }), null);
});

test("a file without an episode marker is used only when nothing matches", () => {
  const entries = [
    { name: "Show.1080p.WEB-DL.srt" },
    { name: "Show.S01E04.srt" },
  ];
  assert.equal(
    selectSubtitleEntry(entries, { season: 1, episode: 4 }).name,
    "Show.S01E04.srt",
  );
  assert.equal(
    selectSubtitleEntry([{ name: "Show.1080p.WEB-DL.srt" }], {
      season: 1,
      episode: 4,
    }).name,
    "Show.1080p.WEB-DL.srt",
  );
  // Without an episode to match, the first usable file wins.
  assert.equal(selectSubtitleEntry(entries).name, "Show.1080p.WEB-DL.srt");
  assert.equal(selectSubtitleEntry([]), null);
});

test("only subtitle extensions are considered", () => {
  const entries = [
    { name: "readme.txt" },
    { name: "poster.jpg" },
    { name: "Show.S01E01.srt" },
  ];
  assert.equal(selectSubtitleEntry(entries).name, "Show.S01E01.srt");
  assert.equal(selectSubtitleEntry([{ name: "readme.txt" }]), null);
  assert.ok(SUBTITLE_EXTS.has("srt") && SUBTITLE_EXTS.has("vtt"));
  assert.ok(!SUBTITLE_EXTS.has("sub"));
});

test("stored (uncompressed) entries are read too", () => {
  const zip = buildZip([
    { name: "Show.S01E01.srt", data: Buffer.from("stored"), compression: 0 },
  ]);
  assert.equal(extractSubtitleFromZip(zip).data.toString("utf8"), "stored");
});

test("a broken archive yields nothing instead of throwing", () => {
  assert.equal(extractSubtitleFromZip(Buffer.from("not a zip")), null);
  assert.equal(extractSubtitleFromZip(Buffer.alloc(0)), null);
  assert.equal(extractSubtitleFromZip(null), null);
});

// ── Decoding ─────────────────────────────────────────────────────────────────

test("utf-8, BOMs and legacy code pages are decoded", () => {
  assert.equal(
    decodeSubtitleBytes(Buffer.from("1\n00:00:01,000 --> 00:00:02,000\nمرحبا", "utf8"))
      .encoding,
    "utf-8",
  );

  const bom = Buffer.concat([Buffer.from([0xef, 0xbb, 0xbf]), Buffer.from("hi", "utf8")]);
  assert.equal(decodeSubtitleBytes(bom).text, "hi");

  const utf16 = Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from("hi", "utf16le")]);
  assert.equal(decodeSubtitleBytes(utf16).text, "hi");

  // Windows-1256 Arabic: 0xC7 0xE4 0xE1 is "انل" in the legacy page.
  const arabic = decodeSubtitleBytes(Buffer.from([0xc7, 0xe4, 0xe1]), { language: "ar" });
  assert.equal(arabic.encoding, "windows-1256");
  assert.equal(arabic.text, "انل");

  // CP949 Korean: 0xC7 0xD1 is "한" in EUC-KR.
  const korean = decodeSubtitleBytes(Buffer.from([0xc7, 0xd1]), { language: "ko" });
  assert.equal(korean.encoding, "euc-kr");
  assert.equal(korean.text, "한");

  // A declared encoding wins when it decodes cleanly.
  const declared = decodeSubtitleBytes(Buffer.from([0xc7, 0xe4, 0xe1]), {
    encoding: "windows-1256",
    language: "ko",
  });
  assert.equal(declared.encoding, "windows-1256");
});

test("mostly-utf-8 text with one broken byte stays utf-8", () => {
  const good = Buffer.from("a".repeat(500), "utf8");
  const broken = Buffer.concat([good, Buffer.from([0xff]), good]);
  const result = decodeSubtitleBytes(broken, { language: "ar" });
  assert.equal(result.encoding, "utf-8");
  assert.ok(result.text.includes("\uFFFD"));
});

test("empty input decodes to an empty string", () => {
  assert.deepEqual(decodeSubtitleBytes(Buffer.alloc(0)), {
    text: "",
    encoding: "utf-8",
  });
});
