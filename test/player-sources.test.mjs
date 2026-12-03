import assert from "node:assert/strict";
import test from "node:test";
import {
  NEEDS_INTERCEPT,
  PLAYER_SOURCES,
  getAnimeSourceUrl,
  getSourceUrl,
  mapSubtitleLang,
  sourceNoSandbox,
  sourceProgressViaFrames,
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
