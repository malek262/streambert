import assert from "node:assert/strict";
import test from "node:test";
import arabicPlayer from "../src/ipc/arabicPlayer.js";

const { rewritePlaylist, proxied } = arabicPlayer._internal;

test("proxies every playlist URI and keeps query strings", () => {
  const playlist = [
    "#EXTM3U",
    '#EXT-X-KEY:METHOD=AES-128,URI="key.bin?token=1"',
    "#EXT-X-STREAM-INF:BANDWIDTH=1",
    "chunk.m3u8?nimblesessionid=107804680",
    "",
  ].join("\n");

  const out = rewritePlaylist(
    playlist,
    "https://fvideo6d.ddns.me/2vod5n/x.mp4/playlist.m3u8",
  );
  const lines = out.split("\n");

  // relative variant resolved against the playlist and proxied
  assert.match(lines[3], /^\/proxy\?t=[a-f0-9]+&url=/);
  const encoded = lines[3].split("url=")[1];
  assert.equal(
    decodeURIComponent(encoded),
    "https://fvideo6d.ddns.me/2vod5n/x.mp4/chunk.m3u8?nimblesessionid=107804680",
  );
  // key URI rewritten too
  assert.match(lines[1], /URI="\/proxy\?t=[a-f0-9]+&url=/);
});

test("escapes dots in proxied URLs so the m3u8 interceptor ignores them", () => {
  const path = proxied("https://host/master.m3u8?t=1");
  assert.ok(!path.includes(".m3u8"), path);
  assert.equal(
    decodeURIComponent(path.split("url=")[1]),
    "https://host/master.m3u8?t=1",
  );
});
