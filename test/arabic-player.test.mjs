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

test("offers a quality menu for multi-quality MP4 and for HLS", () => {
  const { buildPlayerHtml } = arabicPlayer._internal;

  const mp4 = buildPlayerHtml(
    {
      url: "https://cdn/a-1080p.mp4",
      kind: "mp4",
      qualities: [
        { label: "1080p", url: "https://cdn/a-1080p.mp4" },
        { label: "720p", url: "https://cdn/a-720p.mp4" },
      ],
    },
    "nonce",
  );
  assert.match(mp4, /id="qbtn"/);
  assert.match(mp4, /"label":"1080p"/);
  assert.match(mp4, /"label":"720p"/);
  // switching must go through the local proxy, never straight to the CDN
  assert.match(mp4, /proxyFor\(item\.url\)/);

  const hls = buildPlayerHtml({ url: "https://cdn/master.m3u8", kind: "m3u8" }, "nonce");
  assert.match(hls, /hls\.levels/);
  assert.match(hls, /hls\.currentLevel = item\.level/);

  // a single quality is not a choice: the button stays hidden
  const single = buildPlayerHtml(
    { url: "https://cdn/only.mp4", kind: "mp4", qualities: [{ label: "1080p", url: "https://cdn/only.mp4" }] },
    "nonce",
  );
  assert.match(single, /qwrap\.hidden = items\.length < 2/);
});
