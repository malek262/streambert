import assert from "node:assert/strict";
import test from "node:test";
import {
  BINGEAPI_SERVERS,
  preferredServerKey,
  serverNumberFor,
  serversParamFor,
} from "../src/utils/sourceServers.mjs";
import { getSourceUrl } from "../src/utils/playerSources.mjs";

test("documented BingeAPI server names map to their numbers", () => {
  assert.equal(BINGEAPI_SERVERS.yildun, 87);
  // the 13th server the provider added (HLS, 4K, multi-audio)
  assert.equal(BINGEAPI_SERVERS.regulus, 95);
  assert.equal(Object.keys(BINGEAPI_SERVERS).length, 13);
  assert.equal(serverNumberFor("bingeapi", "Yildun"), 87);
  assert.equal(serverNumberFor("bingeapi", " vega "), 86);
  assert.equal(serverNumberFor("bingeapi", "unknown"), null);
  assert.equal(serverNumberFor("vidsrc", "Yildun"), null);
});

test("a preferred server becomes the servers= parameter", () => {
  const url = new URL(
    getSourceUrl("bingeapi", "tv", 1396, 1, 2, {}, null, null, "Yildun"),
  );
  assert.equal(url.searchParams.get("servers"), "87");
});

test("an unknown or unsupported server is simply ignored", () => {
  const known = new URL(
    getSourceUrl("bingeapi", "movie", 27205, null, null, {}, null, null, "Nope"),
  );
  assert.equal(known.searchParams.get("servers"), null);

  const other = new URL(
    getSourceUrl("vidsrc", "movie", 27205, null, null, {}, null, null, "Yildun"),
  );
  assert.equal(other.searchParams.get("servers"), null);
});

test("the preference key is per source and title", () => {
  assert.equal(preferredServerKey("bingeapi", "tv_1396"), "bingeapi:tv_1396");
  assert.equal(serversParamFor("bingeapi", "Sirius"), "80");
});
