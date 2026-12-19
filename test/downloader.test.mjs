import assert from "node:assert/strict";
import test from "node:test";
import http from "node:http";
import { createCipheriv, randomBytes } from "node:crypto";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import {
  DownloadError,
  decryptAes128,
  downloadStream,
  isPlaylist,
  parseAttributes,
  parseByteRange,
  parseMasterPlaylist,
  parseMediaPlaylist,
  sequenceIv,
} from "../src/ipc/downloader.js";

// ── Fixtures ─────────────────────────────────────────────────────────────────

const segment = (seed) => {
  const buffer = Buffer.alloc(376);
  buffer[0] = 0x47;
  buffer.fill(seed, 1);
  return buffer;
};

/** A body that sniffs as MP4, so a fixture is never rejected as junk. */
const mp4Body = (size) => {
  const buffer = randomBytes(size);
  buffer.writeUInt32BE(24, 0);
  buffer.write("ftypisom", 4, "latin1");
  return buffer;
};

const mediaPlaylist = (lines) => ["#EXTM3U", ...lines, "#EXT-X-ENDLIST"].join("\n");

function startServer(routes) {
  const requests = [];
  const server = http.createServer((req, res) => {
    const key = req.url.split("?")[0];
    requests.push({ path: key, range: req.headers.range || null });
    const handler = routes[key];
    if (!handler) {
      res.writeHead(404, { "content-type": "text/plain" });
      res.end("missing");
      return;
    }
    handler(req, res, requests);
  });
  return new Promise((resolve) => {
    server.listen(0, "127.0.0.1", () => {
      const { port } = server.address();
      resolve({
        url: `http://127.0.0.1:${port}`,
        requests,
        count: (name) => requests.filter((entry) => entry.path === name).length,
        close: () =>
          new Promise((done) => {
            server.closeAllConnections?.();
            server.close(() => done());
          }),
      });
    });
  });
}

const serve = (body, type = "video/mp2t") => (req, res) => {
  res.writeHead(200, { "content-type": type, "content-length": body.length });
  res.end(body);
};

async function tempDir() {
  return fs.mkdtemp(path.join(os.tmpdir(), "streambert-dl-"));
}

// ── Parsing ──────────────────────────────────────────────────────────────────

test("parses a media playlist with keys, ranges and an init map", () => {
  const text = mediaPlaylist([
    "#EXT-X-VERSION:6",
    "#EXT-X-TARGETDURATION:10",
    "#EXT-X-MEDIA-SEQUENCE:5",
    '#EXT-X-KEY:METHOD=AES-128,URI="key.bin",IV=0x00000000000000000000000000000005',
    '#EXT-X-MAP:URI="init.mp4",BYTERANGE="100@0"',
    "#EXTINF:9.9,",
    "seg0.ts",
    "#EXT-X-BYTERANGE:200@1000",
    "#EXTINF:9.9,",
    "seg1.ts",
    "#EXT-X-KEY:METHOD=NONE",
    "#EXTINF:9.9,",
    "https://other.example/seg2.ts",
  ]);
  const parsed = parseMediaPlaylist(text, "https://host.example/watch/playlist.m3u8");

  assert.equal(parsed.endList, true);
  assert.equal(parsed.targetDuration, 10);
  assert.equal(parsed.segments.length, 3);
  assert.equal(parsed.segments[0].url, "https://host.example/watch/seg0.ts");
  assert.equal(parsed.segments[0].sequence, 5);
  assert.equal(parsed.segments[0].key.method, "AES-128");
  assert.equal(parsed.segments[0].key.uri, "https://host.example/watch/key.bin");
  assert.equal(parsed.segments[0].key.iv.toString("hex"), "00000000000000000000000000000005");
  assert.deepEqual(parsed.segments[0].map, {
    url: "https://host.example/watch/init.mp4",
    range: { length: 100, offset: 0 },
  });
  assert.deepEqual(parsed.segments[1].range, { length: 200, offset: 1000 });
  assert.equal(parsed.segments[1].sequence, 6);
  assert.equal(parsed.segments[2].key, null);
  assert.equal(parsed.segments[2].url, "https://other.example/seg2.ts");
  assert.equal(parsed.segments[2].sequence, 7);
});

test("a byte range without an offset continues the previous one", () => {
  assert.deepEqual(parseByteRange("300@10", 0), { length: 300, offset: 10 });
  assert.deepEqual(parseByteRange("200", 500), { length: 200, offset: 500 });
  assert.equal(parseByteRange("0", 0), null);
});

test("parses attributes with and without quotes", () => {
  const attrs = parseAttributes('METHOD=AES-128,URI="https://a/b?c=1,d=2",IV=0xAB');
  assert.equal(attrs.METHOD, "AES-128");
  assert.equal(attrs.URI, "https://a/b?c=1,d=2");
  assert.equal(attrs.IV, "0xAB");
});

test("ranks master variants by height, then bandwidth", () => {
  const text = [
    "#EXTM3U",
    '#EXT-X-STREAM-INF:BANDWIDTH=800000,RESOLUTION=640x360',
    "low.m3u8",
    '#EXT-X-STREAM-INF:BANDWIDTH=4000000,RESOLUTION=1920x1080',
    "high.m3u8",
    '#EXT-X-STREAM-INF:BANDWIDTH=2500000,RESOLUTION=1920x1080',
    "mid.m3u8",
  ].join("\n");
  const variants = parseMasterPlaylist(text, "https://host.example/v/");
  assert.equal(variants.length, 3);
  assert.deepEqual(
    variants.map((v) => v.height),
    [360, 1080, 1080],
  );
  const best = [...variants].sort((a, b) => b.height - a.height || b.bandwidth - a.bandwidth)[0];
  assert.equal(best.url, "https://host.example/v/high.m3u8");
});

test("recognises a playlist by body or content type", () => {
  assert.equal(isPlaylist({ headers: {} }, "#EXTM3U\n"), true);
  assert.equal(isPlaylist({ headers: { "content-type": "application/vnd.apple.mpegurl" } }, ""), true);
  assert.equal(isPlaylist({ headers: { "content-type": "video/mp4" } }, "binary"), false);
});

test("decrypts AES-128 with an explicit and a sequence IV", () => {
  const key = randomBytes(16);
  const plain = Buffer.from("0123456789abcdef0123456789abcdef");
  const cipher = createCipheriv("aes-128-cbc", key, sequenceIv(7));
  const encrypted = Buffer.concat([cipher.update(plain), cipher.final()]);
  assert.deepEqual(decryptAes128(encrypted, key, sequenceIv(7)), plain);
  assert.equal(sequenceIv(7).readUInt32BE(12), 7);
});

// ── HLS ──────────────────────────────────────────────────────────────────────

test("downloads an HLS stream in order and reports progress", async () => {
  const dir = await tempDir();
  const parts = [segment(1), segment(2), segment(3)];
  const server = await startServer({
    "/playlist.m3u8": serve(mediaPlaylist(["#EXTINF:9.9,", "s0.ts", "#EXTINF:9.9,", "s1.ts", "#EXTINF:9.9,", "s2.ts"]), "application/vnd.apple.mpegurl"),
    "/s0.ts": serve(parts[0]),
    "/s1.ts": serve(parts[1]),
    "/s2.ts": serve(parts[2]),
  });
  const progress = [];
  const result = await downloadStream({
    url: `${server.url}/playlist.m3u8`,
    dir,
    baseName: "Show (2023) S01 E01",
    remux: false,
    concurrency: 3,
    onProgress: (state) => progress.push(state),
  });
  await server.close();

  assert.equal(result.container, "ts");
  assert.equal(result.remuxed, false);
  assert.equal(result.filePath, path.join(dir, "Show (2023) S01 E01.ts"));
  assert.equal(result.bytes, parts.reduce((sum, part) => sum + part.length, 0));
  assert.deepEqual(await fs.readFile(result.filePath), Buffer.concat(parts));

  const last = progress[progress.length - 1];
  assert.equal(last.done, true);
  assert.equal(last.segmentsDone, 3);
  assert.equal(last.segmentsTotal, 3);
  assert.equal(last.downloaded, result.bytes);

  const leftovers = await fs.readdir(dir);
  assert.deepEqual(leftovers, ["Show (2023) S01 E01.ts"]);
});

test("decrypts AES-128 segments with the media sequence as IV", async () => {
  const dir = await tempDir();
  const key = randomBytes(16);
  const plain = [segment(11), segment(12)];
  const encrypted = plain.map((part, index) => {
    const cipher = createCipheriv("aes-128-cbc", key, sequenceIv(index));
    return Buffer.concat([cipher.update(part), cipher.final()]);
  });
  const server = await startServer({
    "/playlist.m3u8": serve(
      mediaPlaylist([
        '#EXT-X-KEY:METHOD=AES-128,URI="key.bin"',
        "#EXTINF:9.9,",
        "s0.ts",
        "#EXTINF:9.9,",
        "s1.ts",
      ]),
      "application/vnd.apple.mpegurl",
    ),
    "/key.bin": serve(key, "application/octet-stream"),
    "/s0.ts": serve(encrypted[0]),
    "/s1.ts": serve(encrypted[1]),
  });
  const result = await downloadStream({
    url: `${server.url}/playlist.m3u8`,
    dir,
    baseName: "encrypted",
    remux: false,
  });
  await server.close();

  assert.deepEqual(await fs.readFile(result.filePath), Buffer.concat(plain));
  assert.equal(server.count("/key.bin"), 1);
});

test("follows a master playlist to the best variant", async () => {
  const dir = await tempDir();
  const server = await startServer({
    "/master.m3u8": serve(
      [
        "#EXTM3U",
        "#EXT-X-STREAM-INF:BANDWIDTH=900000,RESOLUTION=640x360",
        "low.m3u8",
        "#EXT-X-STREAM-INF:BANDWIDTH=4500000,RESOLUTION=1920x1080",
        "high.m3u8",
      ].join("\n"),
      "application/vnd.apple.mpegurl",
    ),
    "/low.m3u8": serve(mediaPlaylist(["#EXTINF:9,", "low.ts"]), "application/vnd.apple.mpegurl"),
    "/high.m3u8": serve(
      mediaPlaylist(["#EXTINF:9,", "a.ts", "#EXTINF:9,", "b.ts"]),
      "application/vnd.apple.mpegurl",
    ),
    "/low.ts": serve(segment(9)),
    "/a.ts": serve(segment(1)),
    "/b.ts": serve(segment(2)),
  });
  const result = await downloadStream({
    url: `${server.url}/master.m3u8`,
    dir,
    baseName: "variants",
    remux: false,
  });
  await server.close();

  assert.equal(server.count("/low.m3u8"), 0);
  assert.equal(server.count("/high.m3u8"), 1);
  assert.equal(result.bytes, 752);
});

test("writes an init map and fragmented segments as MP4", async () => {
  const dir = await tempDir();
  const init = Buffer.concat([Buffer.from([0, 0, 0, 0x18]), Buffer.from("ftypisom"), Buffer.alloc(12, 7)]);
  const parts = [Buffer.from("moof-one"), Buffer.from("moof-two")];
  const server = await startServer({
    "/playlist.m3u8": serve(
      mediaPlaylist([
        '#EXT-X-MAP:URI="init.mp4"',
        "#EXTINF:4,",
        "s0.m4s",
        "#EXTINF:4,",
        "s1.m4s",
      ]),
      "application/vnd.apple.mpegurl",
    ),
    "/init.mp4": serve(init),
    "/s0.m4s": serve(parts[0]),
    "/s1.m4s": serve(parts[1]),
  });
  const result = await downloadStream({
    url: `${server.url}/playlist.m3u8`,
    dir,
    baseName: "fragmented",
    remux: false,
  });
  await server.close();

  assert.equal(result.container, "mp4");
  assert.deepEqual(await fs.readFile(result.filePath), Buffer.concat([init, ...parts]));
});

test("fetches a separate audio rendition when the variant has none", async () => {
  const dir = await tempDir();
  const video = [segment(1), segment(2)];
  const audio = [segment(8), segment(9)];
  const server = await startServer({
    "/master.m3u8": serve(
      [
        "#EXTM3U",
        '#EXT-X-MEDIA:TYPE=AUDIO,GROUP-ID="aud1",NAME="English",DEFAULT=YES,URI="audio.m3u8"',
        '#EXT-X-STREAM-INF:BANDWIDTH=2000000,RESOLUTION=1280x720,AUDIO="aud1"',
        "video.m3u8",
      ].join("\n"),
      "application/vnd.apple.mpegurl",
    ),
    "/video.m3u8": serve(
      mediaPlaylist(["#EXTINF:9,", "v0.ts", "#EXTINF:9,", "v1.ts"]),
      "application/vnd.apple.mpegurl",
    ),
    "/audio.m3u8": serve(
      mediaPlaylist(["#EXTINF:9,", "a0.ts", "#EXTINF:9,", "a1.ts"]),
      "application/vnd.apple.mpegurl",
    ),
    "/v0.ts": serve(video[0]),
    "/v1.ts": serve(video[1]),
    "/a0.ts": serve(audio[0]),
    "/a1.ts": serve(audio[1]),
  });
  const logs = [];
  const result = await downloadStream({
    url: `${server.url}/master.m3u8`,
    dir,
    baseName: "separate-audio",
    remux: false,
    log: (message) => logs.push(message),
  });
  await server.close();

  assert.equal(server.count("/audio.m3u8"), 1);
  assert.equal(server.count("/a0.ts"), 1);
  assert.equal(server.count("/a1.ts"), 1);
  assert.equal(result.bytes, video.reduce((sum, part) => sum + part.length, 0));
  assert.ok(logs.some((line) => /audio/i.test(line)));
});

test("honours byte-range segments", async () => {
  const dir = await tempDir();
  const blob = randomBytes(4096);
  blob[0] = 0x47;
  const server = await startServer({
    "/playlist.m3u8": serve(
      mediaPlaylist([
        "#EXT-X-BYTERANGE:1000@0",
        "#EXTINF:9,",
        "big.ts",
        "#EXT-X-BYTERANGE:500@1000",
        "#EXTINF:9,",
        "big.ts",
      ]),
      "application/vnd.apple.mpegurl",
    ),
    "/big.ts": (req, res) => {
      const [start, end] = req.headers.range.replace("bytes=", "").split("-").map(Number);
      const slice = blob.subarray(start, end + 1);
      res.writeHead(206, {
        "content-type": "video/mp2t",
        "content-range": `bytes ${start}-${end}/${blob.length}`,
        "content-length": slice.length,
      });
      res.end(slice);
    },
  });
  const result = await downloadStream({
    url: `${server.url}/playlist.m3u8`,
    dir,
    baseName: "ranges",
    remux: false,
  });
  await server.close();

  assert.deepEqual(await fs.readFile(result.filePath), Buffer.concat([blob.subarray(0, 1000), blob.subarray(1000, 1500)]));
});

test("refuses a placeholder image instead of writing it as video", async () => {
  const dir = await tempDir();
  const pixel = Buffer.from("RIFF@\u0000\u0000\u0000WEBPVP8X", "latin1");
  const server = await startServer({
    "/stream.mp4": serve(pixel, "image/webp"),
  });
  await assert.rejects(
    downloadStream({ url: `${server.url}/stream.mp4`, dir, baseName: "broken", remux: false }),
    (error) => error instanceof DownloadError && error.code === "not-media",
  );
  await server.close();
  assert.deepEqual(await fs.readdir(dir), []);
});

test("refuses a playlist whose segments are not media", async () => {
  const dir = await tempDir();
  const server = await startServer({
    "/playlist.m3u8": serve(mediaPlaylist(["#EXTINF:9,", "s0.ts"]), "application/vnd.apple.mpegurl"),
    "/s0.ts": serve(Buffer.from("<html>challenge</html>"), "text/html"),
  });
  await assert.rejects(
    downloadStream({ url: `${server.url}/playlist.m3u8`, dir, baseName: "blocked", remux: false }),
    (error) => error instanceof DownloadError && error.code === "not-media",
  );
  await server.close();
});

test("refuses data that is not a video container", async () => {
  const dir = await tempDir();
  const server = await startServer({
    "/stream.mp4": serve(Buffer.from("not a container at all"), "application/octet-stream"),
  });
  await assert.rejects(
    downloadStream({ url: `${server.url}/stream.mp4`, dir, baseName: "junk", remux: false }),
    (error) => error instanceof DownloadError && error.code === "not-media",
  );
  await server.close();
  assert.deepEqual(await fs.readdir(dir), []);
});

test("resumes after an interrupted download without refetching finished segments", async () => {
  const dir = await tempDir();
  const parts = [segment(1), segment(2), segment(3), segment(4)];
  let blocked = true;
  const server = await startServer({
    "/playlist.m3u8": serve(
      mediaPlaylist(["#EXTINF:9,", "s0.ts", "#EXTINF:9,", "s1.ts", "#EXTINF:9,", "s2.ts", "#EXTINF:9,", "s3.ts"]),
      "application/vnd.apple.mpegurl",
    ),
    "/s0.ts": serve(parts[0]),
    "/s1.ts": serve(parts[1]),
    "/s2.ts": (req, res) => {
      if (blocked) {
        res.writeHead(404, { "content-type": "text/plain" });
        res.end("gone for now");
        return;
      }
      serve(parts[2])(req, res);
    },
    "/s3.ts": serve(parts[3]),
  });

  await assert.rejects(
    downloadStream({ url: `${server.url}/playlist.m3u8`, dir, baseName: "resume", remux: false, concurrency: 1 }),
    (error) => error instanceof DownloadError,
  );
  blocked = false;
  const result = await downloadStream({
    url: `${server.url}/playlist.m3u8`,
    dir,
    baseName: "resume",
    remux: false,
    concurrency: 1,
  });
  await server.close();

  assert.deepEqual(await fs.readFile(result.filePath), Buffer.concat(parts));
  assert.equal(server.count("/s0.ts"), 1);
  assert.equal(server.count("/s1.ts"), 1);
  assert.equal(server.count("/s2.ts"), 2);
  assert.deepEqual((await fs.readdir(dir)).sort(), ["resume.ts"]);
});

test("stops when the caller aborts", async () => {
  const dir = await tempDir();
  const controller = new AbortController();
  const server = await startServer({
    "/playlist.m3u8": serve(
      mediaPlaylist(["#EXTINF:9,", "s0.ts", "#EXTINF:9,", "s1.ts"]),
      "application/vnd.apple.mpegurl",
    ),
    "/s0.ts": (req, res) => {
      controller.abort();
      res.writeHead(200, { "content-type": "video/mp2t" });
      res.end(segment(1));
    },
    "/s1.ts": serve(segment(2)),
  });
  await assert.rejects(
    downloadStream({
      url: `${server.url}/playlist.m3u8`,
      dir,
      baseName: "cancelled",
      remux: false,
      concurrency: 1,
      signal: controller.signal,
    }),
    (error) => error instanceof DownloadError && error.code === "cancelled",
  );
  await server.close();
});

// ── Progressive ──────────────────────────────────────────────────────────────

test("downloads a progressive file with parallel ranges", async () => {
  const dir = await tempDir();
  const body = mp4Body(300000);
  let active = 0;
  let peak = 0;
  const server = await startServer({
    "/movie.mp4": (req, res) => {
      active += 1;
      peak = Math.max(peak, active);
      const range = req.headers.range;
      const finish = () => {
        active -= 1;
      };
      // A small delay keeps the requests overlapping on a local socket.
      setTimeout(() => {
        if (!range) {
          res.writeHead(200, {
            "content-type": "video/mp4",
            "content-length": body.length,
            "accept-ranges": "bytes",
          });
          res.end(body);
          res.on("finish", finish);
          return;
        }
        const [start, end] = range.replace("bytes=", "").split("-").map(Number);
        const slice = body.subarray(start, end + 1);
        res.writeHead(206, {
          "content-type": "video/mp4",
          "content-range": `bytes ${start}-${end}/${body.length}`,
          "content-length": slice.length,
        });
        res.end(slice);
        res.on("finish", finish);
      }, 60);
    },
  });
  const result = await downloadStream({
    url: `${server.url}/movie.mp4`,
    dir,
    baseName: "Movie (2020)",
    chunkBytes: 50000,
    concurrency: 4,
  });
  await server.close();

  assert.equal(result.container, "mp4");
  assert.deepEqual(await fs.readFile(result.filePath), body);
  assert.ok(peak > 1, `expected parallel requests, peak was ${peak}`);
  assert.equal(result.segments, 6);
});

test("streams a progressive file when the host refuses ranges", async () => {
  const dir = await tempDir();
  const body = mp4Body(90000);
  const server = await startServer({
    "/movie.mp4": (req, res) => {
      res.writeHead(200, { "content-type": "video/mp4", "content-length": body.length });
      res.end(body);
    },
  });
  const result = await downloadStream({
    url: `${server.url}/movie.mp4`,
    dir,
    baseName: "no-ranges",
    chunkBytes: 10000,
  });
  await server.close();

  assert.equal(result.segments, 1);
  assert.deepEqual(await fs.readFile(result.filePath), body);
});

test("sends the headers the player used", async () => {
  const dir = await tempDir();
  const seen = [];
  const server = await startServer({
    "/movie.mp4": (req, res) => {
      seen.push(req.headers);
      const body = mp4Body(32);
      res.writeHead(200, { "content-type": "video/mp4", "content-length": body.length });
      res.end(body);
    },
  });
  await downloadStream({
    url: `${server.url}/movie.mp4`,
    dir,
    baseName: "headers",
    headers: { Referer: "https://player.example/watch", Origin: "https://player.example" },
  });
  await server.close();

  assert.ok(seen.length > 0);
  for (const headers of seen) {
    assert.equal(headers.referer, "https://player.example/watch");
    assert.equal(headers.origin, "https://player.example");
  }
});

test("refuses a redirected file when the provider must not be followed", async () => {
  const dir = await tempDir();
  const body = mp4Body(64);
  const server = await startServer({
    "/decoy.mp4": serve(body, "video/mp4"),
    "/movie.mp4": (req, res) => {
      res.writeHead(302, { location: "/decoy.mp4" });
      res.end();
    },
  });

  await assert.rejects(
    downloadStream({
      url: `${server.url}/movie.mp4`,
      dir,
      baseName: "no-redirect",
      followRedirects: false,
    }),
    (error) => error instanceof DownloadError && error.code === "redirect",
  );
  await server.close();

  // The decoy was never fetched, and nothing was written as an episode.
  assert.equal(server.count("/decoy.mp4"), 0);
  const files = await fs.readdir(dir);
  assert.deepEqual(files.filter((name) => !name.endsWith(".part")), []);
});

test("a remux that leaves an unfinished MP4 keeps the transport stream only", async () => {
  const dir = await tempDir();
  const parts = [segment(1), segment(2)];
  const playlist = mediaPlaylist(parts.map((_, index) => ["#EXTINF:9.9,", `s${index}.ts`]).flat());
  const server = await startServer({
    "/playlist.m3u8": (req, res) => {
      const body = Buffer.from(playlist);
      res.writeHead(200, { "content-type": "application/vnd.apple.mpegurl", "content-length": body.length });
      res.end(body);
    },
    "/s0.ts": serve(parts[0]),
    "/s1.ts": serve(parts[1]),
  });
  // A converter that writes part of the output and then fails, like ffmpeg on
  // a full disk.
  const fake = path.join(dir, "fake-ffmpeg");
  await fs.writeFile(fake, "#!/bin/sh\nfor last; do :; done\nprintf 'partial' > \"$last\"\nexit 1\n");
  await fs.chmod(fake, 0o755);

  const result = await downloadStream({
    url: `${server.url}/playlist.m3u8`,
    dir,
    baseName: "unfinished",
    ffmpeg: fake,
  });
  await server.close();

  assert.equal(result.container, "ts");
  const files = (await fs.readdir(dir)).filter((name) => !name.startsWith("fake-ffmpeg"));
  assert.deepEqual(files.sort(), ["unfinished.ts"]);
});
