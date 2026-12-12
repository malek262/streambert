import assert from "node:assert/strict";
import test from "node:test";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import custom from "../src/ipc/iptvCustom.js";

const { parsePlaylist, createStore, detectKind, languageCode } = custom;

const SAMPLE = `#EXTM3U
#EXTINF:-1 tvg-id="bbc.uk" tvg-name="BBC One" tvg-logo="https://logos.example/bbc.png" tvg-language="English" tvg-country="UK" group-title="Documentary; News",BBC One HD
#EXTVLCOPT:http-user-agent=CustomAgent/1.0
#EXTVLCOPT:http-referrer=https://player.example/
http://streams.example/live/1
#EXTINF:-1 group-title="Sports",Sport 4K
https://streams.example/live/2.m3u8
#EXTGRP:Music
#EXTINF:-1,Radio One
https://streams.example/live/3
#EXTINF:-1,Not a stream
ftp://streams.example/live/4
#EXTINF:-1,Duplicate
http://streams.example/live/1
`;

test("an M3U playlist becomes guide rows with the viewer's own metadata", () => {
  const rows = parsePlaylist(SAMPLE, { playlistId: "p1" });

  assert.equal(rows.length, 3, "the ftp line and the duplicate are dropped");
  assert.deepEqual(
    rows.map((row) => [row.name, row.country, row.quality, row.languages, row.groups]),
    [
      ["BBC One HD", "gb", "720p", ["en"], ["Documentary", "News"]],
      ["Sport 4K", "", "2160p", [], ["Sports"]],
      ["Radio One", "", "", [], ["Music"]],
    ],
  );
  assert.equal(rows[0].logo, "https://logos.example/bbc.png");
  assert.equal(rows[0].playlistId, "p1");
  assert.equal(rows[0].stream, "http://streams.example/live/1");
  assert.deepEqual(rows[0].headers, {
    "User-Agent": "CustomAgent/1.0",
    Referer: "https://player.example/",
  });
  assert.equal(rows[1].headers, undefined, "options apply to their own entry only");
  // every row is addressable by a stable key
  assert.equal(new Set(rows.map((row) => row.key)).size, rows.length);
  assert.match(rows[0].key, /^[0-9a-f]{24}$/);
});

test("a playlist without names falls back to the host, and junk is skipped", () => {
  const rows = parsePlaylist(
    `#EXTM3U
#EXTINF:-1 tvg-name="Named"
https://a.example/live
#EXTINF:-1,
https://b.example/live
not a url
`,
    { playlistId: "p2" },
  );
  assert.deepEqual(rows.map((row) => row.name), ["Named", "b.example"]);
  assert.equal(languageCode("العربية"), "ar");
  assert.equal(languageCode("English"), "en");
  assert.equal(languageCode("not a language"), null);
});

function tempDir() {
  return fs.mkdtempSync(path.join(os.tmpdir(), "streambert-iptv-"));
}

const fetchStub = (body) => async () => new Response(body, { status: 200 });

test("playlists are stored, listed, reloaded and removed", async () => {
  const dir = tempDir();
  const store = createStore({ dir, fetchImpl: fetchStub(SAMPLE) });

  const added = await store.add({
    kind: "url",
    value: "https://lists.example/my.m3u",
    name: "  My list  ",
  });
  assert.equal(added.name, "My list");
  assert.equal(added.count, 3);
  assert.equal(added.origin.kind, "url");

  const channels = store.channels(added.id);
  assert.equal(channels.length, 3);
  assert.equal(channels[0].headers, undefined, "headers stay in the main process");
  assert.equal(store.channel(added.id, channels[0].key).stream, channels[0].stream);

  // a reload re-reads the source and keeps the playlist id
  const refreshed = await store.refresh(added.id);
  assert.equal(refreshed.id, added.id);
  assert.equal(refreshed.count, 3);

  // a second playlist gets its own keys
  const other = await store.add({ kind: "url", value: "https://lists.example/b.m3u" });
  assert.equal(store.list().length, 2);
  assert.notEqual(other.id, added.id);
  assert.equal(store.channels(added.id)[0].key !== store.channels(other.id)[0].key, true);

  assert.equal(store.remove(added.id), true);
  assert.equal(store.remove(added.id), false);
  assert.equal(store.channels(added.id), null);
  // the store survives a reload from disk
  const again = createStore({ dir, fetchImpl: fetchStub(SAMPLE) });
  assert.equal(again.list().length, 1);
});

test("a file is only imported when the app's own dialog chose it", async () => {
  const dir = tempDir();
  const file = path.join(dir, "list.m3u");
  fs.writeFileSync(file, SAMPLE);
  const store = createStore({ dir, fetchImpl: fetchStub("") });

  await assert.rejects(
    () => store.add({ kind: "file", value: file }),
    /Choose the playlist file/,
  );

  store.rememberPicked(file);
  const added = await store.add({ kind: "file", value: file });
  assert.equal(added.count, 3);
  assert.equal(added.name, "list.m3u");
});

test("an empty playlist and a bad source are reported, not stored", async () => {
  const dir = tempDir();
  const store = createStore({ dir, fetchImpl: fetchStub("#EXTM3U\n") });
  await assert.rejects(
    () => store.add({ kind: "url", value: "https://lists.example/empty.m3u" }),
    /No channels/,
  );
  assert.equal(store.list().length, 0);
  await assert.rejects(() => store.add({ kind: "url", value: "file:///etc/passwd" }));
});

test("the stream kind is read from the URL, the type or the first bytes", async () => {
  const headers = (type) => new Headers({ "content-type": type });
  assert.equal(await detectKind("https://a.example/live.m3u8", { fetchImpl: fetchStub("") }), "m3u8");
  assert.equal(await detectKind("https://a.example/movie.mp4", { fetchImpl: fetchStub("") }), "mp4");
  assert.equal(
    await detectKind("https://a.example/live/1", {
      fetchImpl: async () => new Response("#EXTM3U\n", { headers: headers("text/plain") }),
    }),
    "m3u8",
  );
  assert.equal(
    await detectKind("https://a.example/live/1", {
      fetchImpl: async () => new Response("ftypisom", { headers: headers("video/mp4") }),
    }),
    "mp4",
  );
  assert.equal(
    await detectKind("https://a.example/live/1", {
      fetchImpl: async () => {
        throw new Error("offline");
      },
    }),
    "m3u8",
    "a probe that fails falls back to what live TV usually is",
  );
});
