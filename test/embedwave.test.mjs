import assert from "node:assert/strict";
import test from "node:test";
import { readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import embedwave from "../src/ipc/embedwave.js";

const {
  createLayer,
  encrypt,
  decrypt,
  parseLabel,
  scoreSource,
  audioMatch,
  describeSource,
  looksLikePageUrl,
  normalizeSource,
  BASE,
  HEADER_POLICY,
  COOLDOWN_MS,
} = embedwave;

const KEY = "38c8cd65d781936f4b9fe1fd985234fd7335699855051abf76ea3493bcfc0120";

// Captured from web.nxsha.app on 2026-12-11 (movie 550, provider "vixo").
const CAPTURED_HASH =
  "U2FsdGVkX1_PTtAkIFr4tAv2mGtNNXH0V-oGhYJXrKDbxj3rlqLZvTdSj-HC1EPgM4n34ZQMBZqD2hfPlA0-ZRNH-fYkB0-O8mSgvEAwpaNT2mWCSVhLr5ZzuC46iTGMKMGEFFnOyHsGUx81IAuWvz0vYukg4yV5F4Mxo6QtwhA";

const guard = async (url) => new URL(url);

const json = (payload, status = 200) =>
  new Response(JSON.stringify(payload), {
    status,
    headers: { "content-type": "application/json" },
  });

const hashed = (payload, key = KEY) => json({ _hash: encrypt(payload, key) });

/** A fake fetch that routes the encrypted API by path and provider. */
function makeFetch(handler) {
  const calls = [];
  const impl = async (url, opts = {}) => {
    const href = String(url);
    calls.push({ url: href, opts });
    return handler(href, opts, calls.length);
  };
  impl.calls = calls;
  return impl;
}

/** Reads the payload the resolver sent, so a route can answer it. */
function sentPayload(url, key = KEY) {
  const q = new URL(url).searchParams.get("q");
  return q ? decrypt(q, key) : null;
}

const serversPayload = (rows) => ({ servers: rows, _req_ts: 1, _req_salt: "x" });

const row = (over = {}) => ({
  id: 1,
  name: "CastVid",
  scraper: "castle",
  position: 2,
  high_priority: 2,
  quality: "HD/SD/FHD",
  country: "in",
  status: "online",
  web_support: true,
  types: ["movie", "tv"],
  isDisable: false,
  flagImg: null,
  ...over,
});

const source = (over = {}) => ({
  id: "castle-0",
  provider: "castle",
  url: "https://cdn.test/stream/master.m3u8",
  org_uri: "https://cdn.test/stream/master.m3u8",
  headers: {},
  quality: "[OST] - HD 720P",
  label: "[OST] - HD 720P",
  isEmbed: false,
  type: "hls",
  ...over,
});

const baseArgs = { type: "tv", tmdbId: 239385, season: 1, episode: 7 };

const layer = (options = {}) =>
  createLayer({ guard, sleep: async () => {}, ...options });

// ── crypto ───────────────────────────────────────────────────────────────────

test("decrypts a payload captured from the live API", () => {
  const data = decrypt(CAPTURED_HASH, KEY);
  assert.deepEqual(data.sources, null);
  assert.equal(data.error, "External API returned 404");
  assert.equal(typeof data._req_ts, "number");
  assert.equal(typeof data._req_salt, "string");
});

test("encrypt and decrypt round-trip through the OpenSSL envelope", () => {
  const payload = { tmdbId: "239385", type: "tv", season: 1, episode: 7 };
  const sealed = encrypt(payload, KEY);
  assert.match(sealed, /^[A-Za-z0-9_-]+$/, "base64url without padding");
  assert.deepEqual(decrypt(sealed, KEY), payload);
  assert.throws(() => decrypt(sealed, "0".repeat(64)));
  assert.throws(() => decrypt("not a payload", KEY));
  assert.throws(() => decrypt(Buffer.from("Salted__short").toString("base64"), KEY));
});

// ── label vocabulary ─────────────────────────────────────────────────────────

test("reads the resolution, size, audio and tags of every label shape", () => {
  const cases = [
    ["Original Audio : 360p - [NX]", { resolution: 360, audio: ["original"], tags: [] }],
    ["Original Audio : 1080p - [NX]", { resolution: 1080, audio: ["original"] }],
    // "sub" names a subtitle language, never an audio track
    ["Arabic sub : 480p - [NX]", { resolution: 480, audio: [] }],
    ["Hindi dub : 1080p - [NX]", { resolution: 1080, audio: ["hindi"] }],
    ["[English] - HD 720P", { resolution: 720, audio: ["english"] }],
    ["[OST] - SD 480P", { resolution: 480, audio: ["original"] }],
    ["HubCloud 10Gbps | 1080p | 1.72 GB | WEB-DL", { resolution: 1080, sizeGB: 1.72, tags: ["WEB-DL"] }],
    [
      "HubCloud | 1080p | 11.4 GB | BluRay | Hindi | English | x264",
      { resolution: 1080, sizeGB: 11.4, audio: ["hindi", "english"], tags: ["BluRay", "x264"] },
    ],
    ["Purstream · pulse · 4K · VOSTFR", { resolution: 2160, tags: ["VOSTFR"] }],
    ["hguider | 1080P", { resolution: 1080 }],
    ["1080p", { resolution: 1080 }],
    ["watchout", { resolution: null }],
  ];
  for (const [label, expected] of cases) {
    const parsed = parseLabel(label);
    for (const [field, value] of Object.entries(expected)) {
      assert.deepEqual(parsed[field], value, `${label} → ${field}`);
    }
  }
  assert.equal(parseLabel("Purstream · pulse · 4K · VOSTFR").audio.length, 0);
  assert.equal(parseLabel("").resolution, null);
  assert.equal(parseLabel("Movie 700 MB").sizeGB, 700 / 1024);
});

test("ranks tags by their best tier, never by stacking them", () => {
  const plain = scoreSource(parseLabel("1080p"));
  const web = scoreSource(parseLabel("1080p WEB-DL"));
  const bluray = scoreSource(parseLabel("1080p BluRay"));
  const stacked = scoreSource(parseLabel("1080p BluRay HDR HEVC 10Bit"));
  assert.ok(bluray > web && web > plain);
  assert.equal(stacked, bluray, "a stacked label never outranks its best tier");
});

test("scores resolution first, then audio, tags, size and latency", () => {
  const hd = scoreSource(parseLabel("720p"), { latencyMs: 0 });
  const fhd = scoreSource(parseLabel("1080p"), { latencyMs: 0 });
  const uhd = scoreSource(parseLabel("4K"), { latencyMs: 0 });
  assert.ok(uhd > fhd && fhd > hd);

  // a preferred language beats an unlabelled or dubbed stream of the same
  // resolution; a label that says nothing scores the same as a wrong one
  const labelled = scoreSource(parseLabel("[Korean] 1080p"), { audioLang: "ko", latencyMs: 0 });
  const unlabelled = scoreSource(parseLabel("1080p"), { audioLang: "ko", latencyMs: 0 });
  const dubbed = scoreSource(parseLabel("[English] 1080p"), { audioLang: "ko", latencyMs: 0 });
  assert.ok(labelled > unlabelled);
  assert.ok(labelled > dubbed);
  assert.equal(unlabelled, dubbed);

  // size and latency are capped
  assert.equal(
    scoreSource(parseLabel("1080p 40 GB"), { latencyMs: 0 }),
    scoreSource(parseLabel("1080p 5 GB"), { latencyMs: 0 }),
  );
  assert.equal(
    scoreSource(parseLabel("1080p"), { latencyMs: 40000 }),
    scoreSource(parseLabel("1080p"), { latencyMs: 4000 }),
  );
});

test("treats the original track and multi-language audio as a match", () => {
  assert.equal(audioMatch(["original"], "original"), 1);
  assert.equal(audioMatch(["multi"], "original"), 1);
  assert.equal(audioMatch(["english"], "original"), 0);
  assert.equal(audioMatch(["vostfr"], "fr"), 0);
  // the app asks for the title's own language, so an original track matches
  assert.equal(audioMatch(["original"], "ko"), 1);
  assert.equal(audioMatch(["korean"], "ko"), 1);
  assert.equal(audioMatch([], "ko"), 0);
});

test("writes a short label for the in-player quality menu", () => {
  const labelled = (label) => ({ label, ...parseLabel(label) });
  assert.equal(
    describeSource(labelled("HubCloud | 1080p | 1.72 GB | WEB-DL")),
    "1080p · 1.72 GB · WEB-DL",
  );
  // a label that carries nothing usable falls back to the provider's own text
  assert.equal(describeSource(labelled("watchout")), "watchout");
  assert.ok(describeSource(labelled("Original Audio : 1080p - [NX]")).length <= 40);
  assert.ok(describeSource(labelled("HubCloud | 1080p | 11.4 GB | BluRay | Hindi | English | x264")).length <= 40);
});

// ── normalization ────────────────────────────────────────────────────────────

test("marks landing pages and unsupported containers as unplayable", () => {
  const page = normalizeSource(
    source({
      url: "https://pixel.hubcloud.mov/?id=abc",
      type: "mp4",
      label: "HubCloud 10Gbps | 1080p | 1.72 GB | WEB-DL",
    }),
    "k4khdhub",
  );
  assert.equal(page.playable, false);
  assert.equal(page.reason, "page");
  assert.equal(page.resolution, 1080);
  assert.equal(page.sizeGB, 1.72);

  const drive = normalizeSource(
    source({ url: "https://hubcloud.mov/drive/go1yk3t4nhl9ozh", type: "mp4" }),
    "k4khdhub-direct",
  );
  assert.equal(drive.reason, "page");

  const mkv = normalizeSource(
    source({ url: "https://cdn.test/a.mkv", type: "mkv", label: "1080p" }),
    "movone",
  );
  assert.equal(mkv.reason, "container");

  const embed = normalizeSource(source({ isEmbed: true }), "castle");
  assert.equal(embed.reason, "embed");

  const hls = normalizeSource(source({}), "castle");
  assert.equal(hls.playable, true);
  assert.equal(hls.type, "m3u8");
  assert.deepEqual(hls.headers, HEADER_POLICY.castle);

  // a signed, extension-less MP4 is a file, not a page
  assert.equal(
    looksLikePageUrl("https://cdn.test/resource/a.mp4?Expires=1&Signature=x", "mp4"),
    false,
  );
  assert.equal(looksLikePageUrl("https://pixeldrain.dev/u/negn6f", "mp4"), true);
});

// ── catalog ──────────────────────────────────────────────────────────────────

test("the catalog drops local embeds, the cookie-gated provider and disabled rows", async () => {
  const rows = [];
  for (let i = 0; i < 26; i++) {
    rows.push(row({ id: i + 1, scraper: `p${i}`, name: `P${i}`, high_priority: i }));
  }
  rows.push(row({ id: "em-8", scraper: "em-8", name: "VidHindi", high_priority: undefined, types: undefined }));
  rows.push(row({ id: 30, scraper: "showbox-online", name: "Xuhd" }));
  rows.push(row({ id: 31, scraper: "off", name: "Off", isDisable: true }));
  rows.push(row({ id: 32, scraper: "movieonly", name: "Movies", types: ["movie"] }));

  const fetchImpl = makeFetch((url) => {
    if (url.startsWith(`${BASE}/api/servers`)) return hashed(serversPayload(rows));
    return new Response("not found", { status: 404 });
  });

  const res = await layer({ fetchImpl }).resolve({ ...baseArgs, mode: "providers" });
  assert.equal(res.ok, true);
  assert.equal(res.providers.length, 26);
  assert.ok(res.providers.length >= 20);
  assert.equal(res.providers.some((p) => p.id.startsWith("em-")), false);
  assert.equal(res.providers.some((p) => p.id === "showbox-online"), false);
  assert.equal(res.providers.some((p) => p.id === "off"), false);
  assert.equal(res.providers.some((p) => p.id === "movieonly"), false);
  // ordered by the provider's own priority
  assert.deepEqual(
    res.providers.map((p) => p.id),
    rows.slice(0, 26).map((r) => r.scraper),
  );
  assert.equal(res.providers[0].webSupport, true);
});

test("a title id is required and a bad one is reported, not guessed", async () => {
  const fetchImpl = makeFetch(() => new Response("not found", { status: 404 }));
  const res = await layer({ fetchImpl }).resolve({ type: "movie" });
  assert.deepEqual(res, { ok: false, error: "Missing title id" });
});

// ── one provider ─────────────────────────────────────────────────────────────

test("returns every source a provider offers, with its labels parsed", async () => {
  const hub = [
    source({ id: "k4khdhub-0", provider: "k4khdhub", url: "https://pixeldrain.dev/u/negn6f", type: "mp4", label: "HubCloud 10Gbps | 1080p | 1.72 GB | WEB-DL" }),
    source({ id: "k4khdhub-1", provider: "k4khdhub", url: "https://pixel.hubcloud.mov/?id=abc", type: "mp4", label: "HubCloud 10Gbps | 1080p | 1.72 GB | WEB-DL" }),
    source({ id: "k4khdhub-2", provider: "k4khdhub", url: "https://pixel.hubcloud.mov/?id=def", type: "mp4", label: "HubCloud 10Gbps | 4K | 4.98 GB | WEB-DL | HDR" }),
    source({ id: "k4khdhub-3", provider: "k4khdhub", url: "https://pixel.hubcloud.mov/?id=ghi", type: "mp4", label: "HubCloud 10Gbps | 4K | 3.13 GB | WEB-DL" }),
    source({ id: "k4khdhub-4", provider: "k4khdhub", url: "https://pixel.hubcloud.mov/?id=jkl", type: "mp4", label: "HubCloud 10Gbps | 4K | 3.13 GB | WEB-DL" }),
  ];
  const direct = Array.from({ length: 10 }, (_, index) =>
    source({
      id: `k4khdhub-direct-${index}`,
      provider: "k4khdhub-direct",
      url: `https://hubcloud.mov/drive/file${index}`,
      type: "mp4",
      label:
        index < 4
          ? "HubCloud | 1080p | 1.72 GB | WEB-DL"
          : "HubCloud | 4K | 4.98 GB | WEB-DL | HDR",
    }),
  );

  const fetchImpl = makeFetch((url) => {
    if (!url.startsWith(`${BASE}/api/sources`)) return new Response("not found", { status: 404 });
    const payload = sentPayload(url);
    return hashed({
      sources: payload.provider === "k4khdhub" ? hub : direct,
      _req_ts: 1,
      _req_salt: "x",
    });
  });

  const resolver = layer({ fetchImpl });
  const five = await resolver.resolve({ ...baseArgs, mode: "sources", provider: "k4khdhub" });
  assert.equal(five.ok, true);
  assert.equal(five.sources.length, 5);
  assert.deepEqual(
    five.sources.map((s) => s.resolution).sort((a, b) => a - b),
    [1080, 1080, 2160, 2160, 2160],
  );
  assert.equal(five.sources[0].sizeGB, 4.98, "the best-ranked label comes first");
  assert.ok(five.sources.every((s) => s.playable === false && s.reason === "page"));

  const ten = await resolver.resolve({ ...baseArgs, mode: "sources", provider: "k4khdhub-direct" });
  assert.equal(ten.sources.length, 10);
});

// ── auto ─────────────────────────────────────────────────────────────────────

/** 24 providers: a few with streams, the rest with the provider's 404 answer. */
function autoFixture() {
  const rows = Array.from({ length: 24 }, (_, index) =>
    row({ id: index + 1, scraper: `p${index}`, name: `P${index}`, high_priority: index }),
  );
  rows[0] = row({ id: 1, scraper: "mahalala", name: "Mahalala", high_priority: 0 });
  rows[1] = row({ id: 2, scraper: "castle", name: "CastVid", high_priority: 1 });

  const byProvider = {
    // the provider's own order starts at 360p
    mahalala: [
      source({ id: "m-0", provider: "mahalala", url: "https://cdn.test/360.mp4", type: "mp4", label: "Original Audio : 360p - [NX]" }),
      source({ id: "m-1", provider: "mahalala", url: "https://cdn.test/1080.mp4", type: "mp4", label: "Original Audio : 1080p - [NX]" }),
      source({ id: "m-2", provider: "mahalala", url: "https://cdn.test/720.mp4", type: "mp4", label: "Arabic sub : 480p - [NX]" }),
    ],
    castle: [
      source({ id: "c-0", provider: "castle", url: "https://cdn.test/castle.m3u8", type: "hls", label: "[OST] - HD 720P" }),
    ],
  };

  return makeFetch((url, opts) => {
    if (url.startsWith(`${BASE}/api/servers`)) return hashed(serversPayload(rows));
    if (url.startsWith(`${BASE}/api/sources`)) {
      const payload = sentPayload(url);
      const sources = byProvider[payload.provider];
      if (!sources) {
        return hashed({ sources: null, error: "External API returned 404", _req_ts: 1, _req_salt: "x" });
      }
      return hashed({ sources, _req_ts: 1, _req_salt: "x" });
    }
    // stream probes
    if (url.startsWith("https://cdn.test/")) {
      const headers = opts.headers || {};
      if (url.includes("castle") && !String(headers.Referer || "").startsWith(BASE)) {
        return new Response("forbidden", { status: 403 });
      }
      if (url.endsWith(".m3u8")) {
        return new Response("#EXTM3U\n#EXTINF:6,\nhttps://cdn.test/s1.ts\n", {
          status: 200,
          headers: { "content-type": "application/vnd.apple.mpegurl" },
        });
      }
      return new Response("ok", { status: 206, headers: { "content-type": "video/mp4" } });
    }
    return new Response("not found", { status: 404 });
  });
}

test("auto-pick never plays the provider's first (360p) source", async () => {
  const fetchImpl = autoFixture();
  const res = await layer({ fetchImpl }).resolve(baseArgs);

  assert.equal(res.ok, true);
  assert.equal(res.provider, "mahalala");
  assert.equal(res.source.resolution, 1080);
  assert.equal(res.source.url, "https://cdn.test/1080.mp4");
  assert.ok(res.providers.length >= 20);
  assert.equal(res.providers.some((p) => p.id.startsWith("em-")), false);
  // the in-player menu lists the playable streams of the chosen provider
  assert.ok(res.qualities.length > 1);
  assert.equal(res.qualities[0].url, res.source.url);
  assert.ok(res.qualities.every((q) => typeof q.label === "string" && q.url.startsWith("https://")));
  // providers that answered "no sources" are reported, not silently dropped
  assert.equal(res.providers.filter((p) => p.status === "empty").length, 22);
});

test("a refused referer is retried once with the provider referer", async () => {
  const fetchImpl = autoFixture();
  const res = await layer({ fetchImpl }).resolve({ ...baseArgs, pin: { provider: "castle" } });

  assert.equal(res.ok, true);
  assert.equal(res.provider, "castle");
  assert.deepEqual(res.source.headers, HEADER_POLICY.castle);
  const probes = fetchImpl.calls.filter((call) => call.url.includes("castle.m3u8"));
  assert.equal(probes.length, 1, "the policy header is already right: no retry needed");

  // a provider with no policy entry is retried once with the fallback referer
  const refused = makeFetch((url, opts) => {
    if (url.startsWith(`${BASE}/api/servers`)) {
      return hashed(serversPayload([row({ id: 1, scraper: "solo", name: "Solo", high_priority: 0 })]));
    }
    if (url.startsWith(`${BASE}/api/sources`)) {
      return hashed({
        sources: [source({ id: "s-0", provider: "solo", url: "https://cdn.test/solo.mp4", type: "mp4", label: "1080p" })],
        _req_ts: 1,
        _req_salt: "x",
      });
    }
    if (url.startsWith("https://cdn.test/solo.mp4")) {
      return String(opts.headers?.Referer || "").startsWith(BASE)
        ? new Response("ok", { status: 206, headers: { "content-type": "video/mp4" } })
        : new Response("forbidden", { status: 403 });
    }
    return new Response("not found", { status: 404 });
  });
  const retried = await layer({ fetchImpl: refused }).resolve(baseArgs);
  assert.equal(retried.ok, true);
  assert.equal(retried.source.headers.Referer, `${BASE}/`);
  assert.equal(
    refused.calls.filter((call) => call.url.includes("solo.mp4")).length,
    2,
    "one attempt without a referer, one with it",
  );
});

test("a stream that refuses every attempt fails soft, never with a blank player", async () => {
  const fetchImpl = makeFetch((url) => {
    if (url.startsWith(`${BASE}/api/servers`)) {
      return hashed(serversPayload([row({ id: 1, scraper: "solo", name: "Solo", high_priority: 0 })]));
    }
    if (url.startsWith(`${BASE}/api/sources`)) {
      return hashed({
        sources: [source({ id: "s-0", provider: "solo", url: "https://cdn.test/solo.mp4", type: "mp4", label: "1080p" })],
        _req_ts: 1,
        _req_salt: "x",
      });
    }
    if (url.startsWith("https://cdn.test/")) return new Response("forbidden", { status: 403 });
    return new Response("not found", { status: 404 });
  });

  const res = await layer({ fetchImpl }).resolve(baseArgs);
  assert.equal(res.ok, false);
  assert.equal(res.error, "Every stream refused this device");
  assert.equal(res.providers.length, 1);
});

test("a landing page is never handed to the player", async () => {
  const fetchImpl = makeFetch((url) => {
    if (url.startsWith(`${BASE}/api/servers`)) {
      return hashed(serversPayload([row({ id: 1, scraper: "hub", name: "Hub", high_priority: 0 })]));
    }
    if (url.startsWith(`${BASE}/api/sources`)) {
      return hashed({
        sources: [
          source({ id: "h-0", provider: "hub", url: "https://pixel.hubcloud.mov/?id=abc", type: "mp4", label: "HubCloud | 4K | 4.98 GB | WEB-DL" }),
        ],
        _req_ts: 1,
        _req_salt: "x",
      });
    }
    return new Response("<html>page</html>", { status: 200, headers: { "content-type": "text/html" } });
  });

  const res = await layer({ fetchImpl }).resolve(baseArgs);
  assert.equal(res.ok, false);
  assert.equal(res.error, "No playable stream found");
});

// ── pinning ──────────────────────────────────────────────────────────────────

test("a pinned provider is asked first and its resolution is preferred", async () => {
  const fetchImpl = autoFixture();
  const res = await layer({ fetchImpl }).resolve({
    ...baseArgs,
    pin: { provider: "castle", resolution: 720, audio: "original" },
  });
  assert.equal(res.ok, true);
  assert.equal(res.provider, "castle");
  // the pinned provider was the first one called
  const firstSourcesCall = fetchImpl.calls.find((call) => call.url.includes("/api/sources"));
  assert.equal(sentPayload(firstSourcesCall.url).provider, "castle");
});

test("a pin with no usable source falls through and is kept", async () => {
  const fetchImpl = makeFetch((url) => {
    if (url.startsWith(`${BASE}/api/servers`)) {
      return hashed(
        serversPayload([
          row({ id: 1, scraper: "empty", name: "Empty", high_priority: 0 }),
          row({ id: 2, scraper: "good", name: "Good", high_priority: 1 }),
        ]),
      );
    }
    if (url.startsWith(`${BASE}/api/sources`)) {
      const payload = sentPayload(url);
      return hashed({
        sources:
          payload.provider === "good"
            ? [source({ id: "g-0", provider: "good", url: "https://cdn.test/good.mp4", type: "mp4", label: "1080p" })]
            : null,
        error: payload.provider === "good" ? undefined : "External API returned 404",
        _req_ts: 1,
        _req_salt: "x",
      });
    }
    if (url.startsWith("https://cdn.test/")) {
      return new Response("ok", { status: 206, headers: { "content-type": "video/mp4" } });
    }
    return new Response("not found", { status: 404 });
  });

  const res = await layer({ fetchImpl }).resolve({ ...baseArgs, pin: { provider: "empty" } });
  assert.equal(res.ok, true);
  assert.equal(res.provider, "good");
});

// ── health ───────────────────────────────────────────────────────────────────

test("a failing provider is not called again during its cooldown", async () => {
  let clock = 1_000_000;
  const rows = [
    row({ id: 1, scraper: "flaky", name: "Flaky", high_priority: 0 }),
    row({ id: 2, scraper: "good", name: "Good", high_priority: 1 }),
  ];
  const fetchImpl = makeFetch((url) => {
    if (url.startsWith(`${BASE}/api/servers`)) return hashed(serversPayload(rows));
    if (url.startsWith(`${BASE}/api/sources`)) {
      const payload = sentPayload(url);
      if (payload.provider === "flaky") return json({ error: "boom" }, 500);
      return hashed({
        sources: [source({ id: "g-0", provider: "good", url: "https://cdn.test/good.mp4", type: "mp4", label: "1080p" })],
        _req_ts: 1,
        _req_salt: "x",
      });
    }
    if (url.startsWith("https://cdn.test/")) {
      return new Response("ok", { status: 206, headers: { "content-type": "video/mp4" } });
    }
    return new Response("not found", { status: 404 });
  });

  const resolver = layer({ fetchImpl, now: () => clock });
  const first = await resolver.resolve(baseArgs);
  assert.equal(first.ok, true);
  const flaky = first.providers.find((p) => p.id === "flaky");
  assert.equal(flaky.status, "error");
  assert.equal(flaky.unavailable, false);

  // inside the cooldown the provider is listed as unavailable and not called
  clock += COOLDOWN_MS - 1;
  const callsBefore = fetchImpl.calls.length;
  const second = await resolver.resolve(baseArgs);
  assert.equal(second.ok, true);
  const unavailable = second.providers.find((p) => p.id === "flaky");
  assert.equal(unavailable.status, "cooldown");
  assert.equal(unavailable.unavailable, true);
  assert.equal(
    fetchImpl.calls
      .slice(callsBefore)
      .some((call) => call.url.includes("/api/sources") && sentPayload(call.url).provider === "flaky"),
    false,
  );

  // and it is tried again once the cooldown expires
  clock += 2;
  await resolver.resolve(baseArgs);
  assert.equal(
    fetchImpl.calls.some(
      (call, index) => index >= callsBefore && call.url.includes("/api/sources") && sentPayload(call.url).provider === "flaky",
    ),
    true,
  );
});

test("a provider that simply has nothing for this title is not cooled down", async () => {
  let clock = 5_000_000;
  const fetchImpl = makeFetch((url) => {
    if (url.startsWith(`${BASE}/api/servers`)) {
      return hashed(serversPayload([row({ id: 1, scraper: "absent", name: "Absent", high_priority: 0 })]));
    }
    if (url.startsWith(`${BASE}/api/sources`)) {
      return hashed({ sources: null, error: "External API returned 404", _req_ts: 1, _req_salt: "x" });
    }
    return new Response("not found", { status: 404 });
  });

  const resolver = layer({ fetchImpl, now: () => clock });
  const first = await resolver.resolve(baseArgs);
  assert.equal(first.ok, false);
  assert.equal(first.providers[0].status, "empty");

  // the same title is answered from the negative cache, without a second call
  const callsBefore = fetchImpl.calls.length;
  const second = await resolver.resolve(baseArgs);
  assert.equal(second.providers[0].status, "empty");
  assert.equal(
    fetchImpl.calls.slice(callsBefore).some((call) => call.url.includes("/api/sources")),
    false,
  );

  // another title asks again: the provider itself is healthy
  const other = await resolver.resolve({ ...baseArgs, tmdbId: 550, type: "movie" });
  assert.equal(other.providers[0].status, "empty");
  assert.equal(
    fetchImpl.calls.slice(callsBefore).some((call) => call.url.includes("/api/sources")),
    true,
  );
  assert.equal(resolver._internal.coolingDown("absent"), false);
});

// ── key rotation ─────────────────────────────────────────────────────────────

test("a rotated key is read from the bundle and the call is retried once", async () => {
  const rotated = "a".repeat(64);
  let bundleServed = false;
  const fetchImpl = makeFetch((url) => {
    if (url.includes("/_next/static/chunks/")) {
      bundleServed = true;
      return new Response(`(globalThis.TURBOPACK||[]).push([41159,a=>{let c="${rotated}";}]);`, {
        status: 200,
        headers: { "content-type": "application/javascript" },
      });
    }
    if (url === `${BASE}/`) {
      return new Response('<script src="/_next/static/chunks/x.js"></script>', { status: 200 });
    }
    if (url.startsWith(`${BASE}/api/servers`)) {
      return hashed(
        serversPayload([row({ id: 1, scraper: "solo", name: "Solo" })]),
        rotated,
      );
    }
    return new Response("not found", { status: 404 });
  });

  const res = await layer({ fetchImpl }).resolve({ ...baseArgs, mode: "providers" });
  assert.equal(res.ok, true);
  assert.equal(res.providers.length, 1);
  assert.equal(bundleServed, true);
});

// ── renderer boundary ────────────────────────────────────────────────────────

test("no renderer file can reach the crypto", () => {
  const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
  const walk = (dir) => {
    const out = [];
    for (const entry of readdirSync(dir)) {
      const full = path.join(dir, entry);
      if (statSync(full).isDirectory()) out.push(...walk(full));
      else if (/\.(js|jsx|mjs|cjs)$/.test(entry)) out.push(full);
    }
    return out;
  };
  const offenders = [];
  for (const dir of ["src/utils", "src/pages", "src/components"]) {
    for (const file of walk(path.join(root, dir))) {
      const text = readFileSync(file, "utf8");
      if (/node:crypto|require\(["']crypto["']\)|from ["']crypto["']/.test(text)) {
        offenders.push(path.relative(root, file));
      }
    }
  }
  assert.deepEqual(offenders, []);
});

// ── the provider's own subtitle list ─────────────────────────────────────────

test("the provider's subtitle list is normalized, deduplicated and cached", async () => {
  const rows = [
    { id: "239385-tv-0", title: "English", language: "en", uri: "https://dl.opensubtitles.org/a/file/1" },
    { id: "239385-tv-1", title: "Arabic", language: "ar", uri: "https://dl.opensubtitles.org/a/file/2" },
    { id: "239385-tv-0b", title: "English", language: "en", uri: "https://dl.opensubtitles.org/a/file/1" },
    { id: "bad", title: "Ftp", language: "en", uri: "ftp://example.org/x" },
    { id: "no-lang", title: "Broken", language: "", uri: "https://dl.opensubtitles.org/a/file/3" },
  ];
  let now = 0;
  const fetchImpl = makeFetch((url) => {
    if (!url.startsWith(`${BASE}/api/subtitles`)) return new Response("not found", { status: 404 });
    return hashed({ subtitles: rows, _req_ts: 1, _req_salt: "x" });
  });
  const resolver = layer({ fetchImpl, now: () => now });

  const first = await resolver.listSubtitles(baseArgs);
  assert.equal(first.ok, true);
  assert.deepEqual(
    first.subtitles.map((row) => [row.label, row.lang, row.url]),
    [
      ["English", "en", "https://dl.opensubtitles.org/a/file/1"],
      ["Arabic", "ar", "https://dl.opensubtitles.org/a/file/2"],
    ],
  );

  now += 60_000;
  const second = await resolver.listSubtitles(baseArgs);
  assert.deepEqual(second, first);
  assert.equal(
    fetchImpl.calls.filter((call) => call.url.startsWith(`${BASE}/api/subtitles`)).length,
    1,
    "a second resolve reuses the list",
  );

  // a failed lookup is not an error for playback
  const failing = layer({
    fetchImpl: makeFetch(() => new Response("nope", { status: 500 })),
  });
  assert.deepEqual(await failing.listSubtitles(baseArgs), { ok: false, subtitles: [] });
});

test("a resolved stream carries the provider's subtitle tracks", async () => {
  const fetchImpl = autoFixture();
  const original = fetchImpl;
  const withSubtitles = makeFetch((url, opts) => {
    if (url.startsWith(`${BASE}/api/subtitles`)) {
      return hashed({
        subtitles: [
          { id: "sub-0", title: "Arabic", language: "ar", uri: "https://dl.opensubtitles.org/a/file/9" },
        ],
        _req_ts: 1,
        _req_salt: "x",
      });
    }
    return original(url, opts);
  });
  const res = await layer({ fetchImpl: withSubtitles }).resolve(baseArgs);
  assert.equal(res.ok, true);
  assert.deepEqual(res.subtitles, [
    { url: "https://dl.opensubtitles.org/a/file/9", lang: "ar", label: "Arabic" },
  ]);
});
