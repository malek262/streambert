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
  sourceAltHosts,
  sourceGroup,
  sourceHosts,
  sourceIsAsync,
  sourceIsDisabled,
  sourceIsTitleResolved,
  sourceResolver,
  sourceNoDownload,
  sourceNoSandbox,
  sourceNoSubtitles,
  sourceSkipsResetGuard,
  sourceProgressViaFrames,
  sourceSupportsAudioLang,
  sourceSupportsAnime,
  sourceSupportsProgress,
  sourceUsesProgressEvents,
  urlWithHost,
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
  // KinoHub served a shell without a player and is gone from the picker
  assert.equal(PLAYER_SOURCES.some((source) => source.id === "kinohub"), false);
  assert.deepEqual(
    grouped[0].sources.map((source) => source.id),
    ["cinemana", "akwam", "alooytv", "wecima", "mycima", "faselhd", "lodynet", "shahid4u"],
  );
});

test("the default source is not sandboxed, as its own docs require", () => {
  // Vidrift's docs: "a sandbox attribute on the iframe … breaks it", and it is
  // the default source for every non-anime title.
  assert.equal(sourceNoSandbox("vidrift"), true);
  assert.equal(sourceNoSandbox("bingeapi"), true);
  assert.equal(sourceNoSandbox("vidsrcpk"), true);
  assert.equal(sourceNoSandbox("vidsrc"), false);
});

test("switches off a source nothing can be resolved from", () => {
  // Lodynet's server list is filled in by the site's own JavaScript behind a
  // login check, and its extractable server is gone.
  assert.equal(sourceIsDisabled("lodynet"), true);
  assert.equal(sourceIsDisabled("akwam"), false);
  assert.equal(sourceIsDisabled("does-not-exist"), false);
});

test("adds the providers the audit verified live", () => {
  assert.equal(
    getSourceUrl("nontongo", "movie", 27205),
    "https://nontongo.win/embed/movie/27205",
  );
  assert.equal(
    getSourceUrl("nontongo", "tv", 93405, 1, 2),
    "https://nontongo.win/embed/tv/93405/1/2",
  );
  // the series route carries season/episode in the path
  assert.equal(
    getSourceUrl("twoembed", "tv", 93405, 1, 2),
    "https://2embed.cc/embedtv/93405&s=1&e=2",
  );
  assert.equal(getSourceUrl("twoembed", "movie", 27205), "https://2embed.cc/embed/27205");
  assert.equal(
    getSourceUrl("autoembed", "tv", 93405, 1, 2),
    "https://autoembed.me/tv/tmdb/93405-1-2",
  );
  // embedwave.cc only wraps web.nxsha.app and forwards nothing, so the web
  // fallback points at the provider itself with its promo chrome switched off
  assert.equal(
    getSourceUrl("embedwave", "tv", 93405, 1, 2),
    "https://web.nxsha.app/embed/tv/93405/1/2?server=awsply&disable_app_ad=true&disable_dl_button=true&autoplay=1",
  );
  assert.equal(sourceNoSandbox("embedwave"), true);
  for (const id of ["nontongo", "twoembed", "autoembed", "embedwaveNative", "embedwave"]) {
    assert.ok(NEEDS_INTERCEPT.includes(id), id);
  }
});

test("resolves EmbedWave natively instead of opening the provider's player", () => {
  // the native entry never navigates anywhere: the main process resolves it
  assert.equal(sourceIsAsync("embedwaveNative"), true);
  assert.equal(sourceResolver("embedwaveNative"), "embedwave");
  assert.equal(sourceIsTitleResolved("embedwaveNative"), true);
  // The built-in downloader takes the resolved stream with its headers.
  assert.equal(sourceNoDownload("embedwaveNative"), false);
  assert.equal(sourceSupportsProgress("embedwaveNative"), true);
  assert.equal(sourceSkipsResetGuard("embedwaveNative"), true);
  assert.equal(sourceGroup("embedwaveNative"), "foreign");
  assert.equal(getSourceUrl("embedwaveNative", "tv", 93405, 1, 2), "https://web.nxsha.app/");
  // the web player stays a separate, last-resort entry
  assert.equal(sourceIsTitleResolved("embedwave"), false);
  assert.equal(sourceIsAsync("embedwave"), false);
  assert.equal(sourceResolver("embedwave"), null);
});

test("falls back to a provider mirror on the same source id", () => {
  assert.deepEqual(sourceAltHosts("vidsrc"), ["https://vsembed.ru"]);
  assert.deepEqual(sourceHosts("vidsrc"), ["https://vidsrc.sh", "https://vsembed.ru"]);
  assert.deepEqual(sourceAltHosts("vidlink"), []);
  assert.equal(
    urlWithHost("https://vidsrc.sh/embed/movie/550?autoplay=1", "https://vsembed.ru"),
    "https://vsembed.ru/embed/movie/550?autoplay=1",
  );
  assert.equal(urlWithHost("not a url", "https://vsembed.ru"), "not a url");
});

test("uses the anime routes the providers actually expose", () => {
  assert.equal(
    getAnimeSourceUrl("vidsrc", 21, 3, "sub"),
    "https://vidsrc.sh/embed/anime/21/3?autoplay=1",
  );
  assert.equal(
    getAnimeSourceUrl("vidrift", 21, 3, "sub"),
    "https://embed.vidrift.net/embed/anilist/21/3?title=true&hide=next%2Cepisodes%2Ccast",
  );
  assert.equal(
    getAnimeSourceUrl("nontongo", 21, 3, "sub"),
    "https://nontongo.win/anime/21/3/play",
  );
  // VidLink's anime route is keyed by MyAnimeList, not AniList
  assert.equal(getAnimeSourceUrl("vidlink", 21, 3, "sub"), null);
  assert.equal(
    getAnimeSourceUrl("vidlink", 21, 3, "dub", {}, 1234),
    "https://vidlink.pro/anime/1234/3/dub?autoplay=true&title=false&poster=false&nextbutton=false",
  );
  for (const id of ["vidsrc", "vidrift", "vidlink", "nontongo", "vidnest"]) {
    assert.equal(sourceSupportsAnime(id), true, id);
  }
  assert.equal(sourceSupportsAnime("bingeapi"), false);
});

test("marks the title-resolved providers and their player constraints", () => {
  for (const id of ["cinemana", "akwam", "alooytv", "wecima", "mycima", "faselhd", "lodynet", "shahid4u"]) {
    assert.equal(sourceIsTitleResolved(id), true, id);
    assert.equal(sourceIsAsync(id), true, id);
    // The built-in downloader takes the resolved stream with its headers.
    assert.equal(sourceNoDownload(id), false, id);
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
  // the chain keeps walking inside the group
  assert.equal(getNextSourceId("vidrift", { type: "tv" }), "devideosrc");
  assert.equal(getNextSourceId("autoembed", { type: "movie" }), "embedwaveNative");
  // nothing left after the last source
  assert.equal(getNextSourceId("embedwave", { type: "movie" }), null);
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
