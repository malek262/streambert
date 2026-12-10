import assert from "node:assert/strict";
import test from "node:test";
import {
  NEEDS_INTERCEPT,
  PLAYER_SOURCES,
  SOURCE_GROUPS,
  getAnimeSourceUrl,
  getGroupedSources,
  getNextSourceId,
  getSourceUrl,
  mapSubtitleLang,
  sourceGroup,
  sourceIsAsync,
  sourceIsTitleResolved,
  sourceNoDownload,
  sourceNoSandbox,
  sourceNoSubtitles,
  sourceProgressViaFrames,
  sourceSupportsAudioLang,
  sourceSupportsProgress,
  sourceUsesProgressEvents,
} from "../src/utils/playerSources.mjs";

test("builds a BingeAPI movie URL with Arabic subtitles and app theme", () => {
  const url = new URL(
    getSourceUrl("bingeapi", "movie", 27205, null, null, {}, "#e50914", "ar"),
  );

  assert.equal(url.origin, "https://bingeapi.st");
  assert.equal(url.pathname, "/embed/movie/27205");
  assert.equal(url.searchParams.get("autoplay"), "1");
  assert.equal(url.searchParams.get("color"), "e50914");
  assert.equal(url.searchParams.get("sub_lang"), "ara");
  assert.equal(url.searchParams.get("sub_os"), "1");
  assert.equal(url.searchParams.get("episodes"), "0");
});

test("builds VidLink TV URLs without treating its audio API as subtitles", () => {
  const url = new URL(
    getSourceUrl("vidlink", "tv", 1399, 1, 1, {}, "#63b8bc", "ar"),
  );

  assert.equal(url.origin, "https://vidlink.pro");
  assert.equal(url.pathname, "/tv/1399/1/1");
  assert.equal(url.searchParams.get("primaryColor"), "63b8bc");
  assert.equal(url.searchParams.get("autoplay"), "true");
  assert.equal(url.searchParams.has("sub"), false);
});

test("moves VidSrc to the current official domain and keeps ds_lang", () => {
  const url = new URL(
    getSourceUrl("vidsrc", "movie", 27205, null, null, {}, null, "ar"),
  );

  assert.equal(url.origin, "https://vidsrc.sh");
  assert.equal(url.pathname, "/embed/movie/27205");
  assert.equal(url.searchParams.get("ds_lang"), "ar");
});

test("maps supported provider language codes and leaves unknown codes intact", () => {
  assert.equal(mapSubtitleLang("bingeapi", "ar"), "ara");
  assert.equal(mapSubtitleLang("bingeapi", "zh-CN"), "chi");
  assert.equal(mapSubtitleLang("bingeapi", "xx"), "xx");
  assert.equal(mapSubtitleLang("vidlink", "ar"), "ar");
});

test("marks event-based sources and BingeAPI sandbox requirements", () => {
  assert.equal(sourceUsesProgressEvents("bingeapi"), true);
  assert.equal(sourceUsesProgressEvents("vidlink"), true);
  assert.equal(sourceProgressViaFrames("bingeapi"), true);
  assert.equal(sourceNoSandbox("bingeapi"), true);
  assert.equal(sourceNoSandbox("vidfast"), false);
  assert.deepEqual(
    NEEDS_INTERCEPT.filter((id) => ["bingeapi", "vidlink", "vixsrc", "vidfast"].includes(id)),
    ["bingeapi", "vidlink", "vixsrc", "vidfast"],
  );
});

test("builds anime route only for sources that expose one", () => {
  assert.equal(
    getAnimeSourceUrl("vidnest", 21, 3, "dub"),
    "https://vidnest.fun/anime/21/3/dub",
  );
  assert.equal(getAnimeSourceUrl("vidlink", 21, 3, "sub"), null);
});

test("does not keep the dead Vidlove source in the source picker", () => {
  assert.equal(PLAYER_SOURCES.some(({ id }) => id === "vidlove"), false);
});

test("groups every source and keeps the picker order", () => {
  assert.deepEqual(
    SOURCE_GROUPS.map((group) => group.id),
    ["arabic", "anime", "foreign"],
  );
  assert.ok(PLAYER_SOURCES.every((source) => SOURCE_GROUPS.some((g) => g.id === source.group)));

  const grouped = getGroupedSources({ type: "tv" });
  assert.deepEqual(
    grouped.map((group) => group.id),
    ["arabic", "anime", "foreign"],
  );
  // KinoHub is movie-only, so it must not appear on the series page
  assert.equal(
    grouped.flatMap((group) => group.sources).some((source) => source.id === "kinohub"),
    false,
  );
  assert.deepEqual(
    grouped[0].sources.map((source) => source.id),
    ["cinemana", "akwam", "alooytv", "wecima", "mycima", "faselhd", "lodynet", "shahid4u"],
  );
});

test("marks the title-resolved providers and their player constraints", () => {
  for (const id of ["cinemana", "akwam", "alooytv", "wecima", "mycima", "faselhd", "lodynet", "shahid4u"]) {
    assert.equal(sourceIsTitleResolved(id), true, id);
    assert.equal(sourceIsAsync(id), true, id);
    assert.equal(sourceNoDownload(id), true, id);
    assert.equal(sourceNoSubtitles(id), true, id);
    assert.equal(sourceSupportsProgress(id), true, id);
    assert.equal(sourceGroup(id), "arabic", id);
    assert.ok(NEEDS_INTERCEPT.includes(id), id);
  }
  assert.equal(sourceIsTitleResolved("vidsrc"), false);
  assert.equal(sourceNoDownload("vidsrc"), false);
  assert.equal(sourceGroup("hianime"), "anime");
  assert.equal(sourceGroup("vidnest"), "anime");
  assert.equal(sourceGroup("bingeapi"), "foreign");
});

test("walks the failover chain group by group without looping", () => {
  // inside the Arabic group
  assert.equal(getNextSourceId("cinemana", { type: "movie" }), "akwam");
  // last Arabic source falls through to the next group
  assert.equal(getNextSourceId("shahid4u", { type: "movie" }), "vidnest");
  // a non-anime title never lands on the anime-only group
  assert.equal(getNextSourceId("shahid4u", { type: "movie", isAnime: false }), "bingeapi");
  // series skip movie-only sources
  assert.equal(getNextSourceId("vidrift", { type: "tv" }), "devideosrc");
  // nothing left after the last source
  assert.equal(getNextSourceId("kinohub", { type: "movie" }), null);
  // unknown ids start at the beginning of their group
  assert.equal(getNextSourceId("does-not-exist", { type: "movie" }), "cinemana");
});

test("asks VixSrc for the title's original audio track", () => {
  const url = new URL(
    getSourceUrl("vixsrc", "tv", 93405, 1, 1, {}, "#e50914", null, null, "ko"),
  );
  assert.equal(url.pathname, "/tv/93405/1/1");
  assert.equal(url.searchParams.get("lang"), "ko");
  assert.equal(url.searchParams.get("primaryColor"), "e50914");

  // Nothing is sent when the language is unknown, and the subtitle language
  // never leaks into the audio parameter.
  const plain = new URL(getSourceUrl("vixsrc", "movie", 27205));
  assert.equal(plain.searchParams.get("lang"), null);
  const subtitleOnly = new URL(
    getSourceUrl("vixsrc", "movie", 27205, null, null, {}, null, "ar"),
  );
  assert.equal(subtitleOnly.searchParams.get("lang"), null);

  assert.equal(sourceSupportsAudioLang("vixsrc"), true);
  assert.equal(sourceSupportsAudioLang("bingeapi"), false);
  // A provider without an audio parameter must ignore the language.
  const binge = new URL(
    getSourceUrl("bingeapi", "movie", 27205, null, null, {}, null, null, null, "ko"),
  );
  assert.equal(binge.searchParams.get("lang"), null);
});

test("builds VidSrc.pk URLs and keeps its sandbox requirement", () => {
  assert.equal(
    getSourceUrl("vidsrcpk", "movie", 27205),
    "https://embed.vidsrc.pk/movies/27205",
  );
  assert.equal(
    getSourceUrl("vidsrcpk", "tv", 93405, 1, 1),
    "https://embed.vidsrc.pk/tv/93405/1/1",
  );
  assert.equal(sourceNoSandbox("vidsrcpk"), true);
  assert.equal(sourceGroup("vidsrcpk"), "foreign");
  assert.equal(sourceProgressViaFrames("vidsrcpk"), true);
  assert.ok(NEEDS_INTERCEPT.includes("vidsrcpk"));
});
