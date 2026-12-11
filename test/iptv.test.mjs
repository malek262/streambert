import assert from "node:assert/strict";
import test from "node:test";
import iptv from "../src/ipc/iptv.js";
import guest from "../src/ipc/iptvGuest.js";
import {
  channelStatus,
  filterChannels,
  observePlayback,
  recordChannelResult,
} from "../src/utils/iptvDirectory.mjs";

const { BASE, parseEmbed, normalizeChannels, createLanguageIndex, createDirectory } = iptv;
const { canRequestInGuest } = guest;
const channel = (name, number, extra = {}) => ({
  name, country: "us", group: "Documentary;Science", quality: "1080p",
  embed: `${BASE}/embed/channel/${number}?source=documentary`, ...extra,
});

test("only accepts published NgoLiveTV channel URLs for their own source", () => {
  const sports = `${BASE}/embed/channel/8`;
  assert.equal(parseEmbed(sports, "sports", "sports"), sports);
  assert.equal(parseEmbed(sports, "news", "sports"), null);
  const valid = `${BASE}/embed/channel/8?source=documentary`;
  assert.equal(parseEmbed(valid, "documentary", "sports"), valid);
  for (const invalid of [
    valid + "&extra=1", valid + "&source=documentary", valid + "#anything",
    valid.replace("https:", "http:"), valid.replace("tv.nontongo.win", "tv.nontongo.win.example.org"),
    valid.replace("tv.nontongo.win", "user@tv.nontongo.win"),
    `${BASE}/embed/channel/0`, `${BASE}/embed/channel/8?url=https://example.org/playlist`,
  ]) assert.equal(parseEmbed(invalid, "documentary", "sports"), null);
});

test("keeps the numbered route from the API, cleans metadata, and drops ambiguous routes", () => {
  const [row, other] = normalizeChannels({ channels: [
    channel('like Gecko) Chrome/150 Safari/537.36" group-title="Documentary",History HD [Not 24/7]', 25, {
      id: "ch-0", lang: "eng;deu", logo: "http://example.org/logo.png",
    }),
    channel("Another station", 62, { id: "ch-0", logo: "https://i.imgur.com/logo.png" }),
    channel("Ambiguous", 70), channel("Wrong station", 70),
    channel("Wrong playlist", 9, { embed: `${BASE}/embed/channel/9?source=news` }),
  ] }, "documentary", "sports");
  assert.equal(row.name, "History HD");
  assert.deepEqual(row.languages, ["en", "de"]);
  assert.equal(row.limitedHours, true);
  assert.equal(row.embed, `${BASE}/embed/channel/25?source=documentary`);
  assert.deepEqual(row.groups, ["Documentary", "Science"]);
  assert.equal(row.logo, null);
  assert.equal(other.logo, "https://i.imgur.com/logo.png");
  assert.equal(normalizeChannels({ channels: [channel("Ambiguous", 70), channel("Wrong station", 70)] }, "documentary").length, 0);
  assert.notEqual(row.key, other.key);
  assert.notEqual(row.key, normalizeChannels({ channels: [channel("A different station", 25)] }, "documentary")[0].key);
});

test("language enrichment matches channel country and explicit feed name without guessing by country", () => {
  const index = createLanguageIndex([
    { id: "planet.de", name: "Planet", country: "DE" },
    { id: "history.us", name: "History", country: "US" },
    { id: "sport.gb", name: "Sport", country: "GB" },
  ], [
    { channel: "planet.de", name: "DE", languages: ["deu"] },
    { channel: "planet.de", name: "EN", alt_names: ["English"], languages: ["eng"] },
    { channel: "history.us", name: "SD", languages: ["eng"] },
    { channel: "history.us", name: "HD", languages: ["eng"] },
    { channel: "sport.gb", name: "SD", languages: ["eng", "cym"] },
  ]);
  assert.deepEqual(index({ name: "Planet EN", country: "de" }), ["en"]);
  assert.deepEqual(index({ name: "Planet (English)", country: "de" }), ["en"]);
  assert.deepEqual(index({ name: "Planet", country: "de" }), []);
  assert.deepEqual(index({ name: "Planet", country: "us" }), []);
  assert.deepEqual(index({ name: "History", country: "us" }), ["en"]);
  assert.deepEqual(index({ name: "Sport", country: "uk" }), ["cy", "en"]);
  assert.deepEqual(index({ name: "Unlisted", country: "us" }), []);
});

test("only the expected guest document and its provider resources are allowed", () => {
  const embed = `${BASE}/embed/channel/9?source=documentary`;
  assert.equal(canRequestInGuest(embed, "mainFrame"), true);
  assert.equal(canRequestInGuest(`${BASE}/`, "mainFrame"), false);
  assert.equal(canRequestInGuest(`${BASE}/js/embed.js?v=20`, "script"), true);
  assert.equal(canRequestInGuest("https://cdn.jsdelivr.net/npm/hls.js@1/dist/hls.min.js", "script"), true);
  assert.equal(canRequestInGuest("https://cdn.jsdelivr.net/npm/hls.js@1/dist/hls.min.js", "subFrame"), false);
  // Channel logos live on the open web; everything else must be the provider.
  assert.equal(canRequestInGuest("https://example.org/logo.png", "image"), true);
  assert.equal(canRequestInGuest("http://example.org/logo.png", "image"), false);
  assert.equal(canRequestInGuest("data:image/png;base64,AAAA", "image"), true);
  assert.equal(canRequestInGuest("https://example.org/player.js", "script"), false);
  assert.equal(canRequestInGuest("https://example.org/page", "subFrame"), false);
  assert.equal(canRequestInGuest("https://user:pass@example.org/logo.png", "image"), false);
  assert.equal(canRequestInGuest("http://127.0.0.1/", "subFrame"), false);
});

test("deduplicates and caches public directory requests, rejects unknown source paths", async () => {
  let now = 0;
  const requests = [];
  const directory = createDirectory({
    now: () => now,
    fetchImpl: async (target, options) => {
      const url = new URL(target);
      requests.push(url.pathname + url.search);
      assert.equal(url.origin, BASE);
      assert.equal(options.redirect, "error");
      assert.deepEqual(Object.keys(options.headers), ["Accept"]);
      if (url.pathname === "/api/sources") return Response.json({ default: "sports", sources: [
        { id: "sports", name: "Sports", kind: "category" },
        { id: "documentary", name: "Documentary", kind: "category" },
        { id: "sports", name: "Duplicate", kind: "category" },
        { id: "url=invalid", name: "Invalid", kind: "category" },
      ] });
      return Response.json({ source: { id: "documentary" }, channels: [channel("Planet", 4)] });
    },
  });
  const [sources, one, two] = await Promise.all([directory.sources(), directory.channels("documentary"), directory.channels("documentary")]);
  assert.deepEqual(sources.sources.map((source) => source.id), ["sports", "documentary"]);
  assert.equal(one, two);
  assert.equal(one.channels.length, 1);
  assert.deepEqual(requests, ["/api/sources", "/api/channels?source=documentary"]);
  await assert.rejects(directory.channels("news"));
  await assert.rejects(directory.channels("../api/health"));
  now += 10 * 60_000 + 1;
  await directory.channels("documentary");
  assert.equal(requests.length, 4);
});

test("failed requests are not cached as valid or redirected to another site", async () => {
  let calls = 0;
  const directory = createDirectory({ fetchImpl: async () => {
    if (++calls === 1) return new Response("Not JSON", { status: 503 });
    if (calls === 2) return new Response("{}", { headers: { "content-length": "50000000" } });
    return Response.json({ default: "sports", sources: [{ id: "sports", name: "Sports", kind: "category" }] });
  } });
  await assert.rejects(directory.sources());
  await assert.rejects(directory.sources());
  assert.equal((await directory.sources()).defaultId, "sports");
});

test("documentary and English filters combine; proven playback outranks untested; failures expire", () => {
  const now = 600_000;
  const channels = [
    { key: "a", name: "Alpha", country: "us", groups: ["Documentary"], languages: ["en"] },
    { key: "b", name: "Bravo", country: "de", groups: ["Documentary"], languages: [], geoBlocked: true },
    { key: "c", name: "Cinema", country: "us", groups: ["Movies"], languages: ["en"] },
    { key: "d", name: "Delta", country: "de", groups: ["Documentary"], languages: ["en", "de"] },
    { key: "e", name: "Echo", country: "us", groups: ["Documentary"], languages: [] },
  ];
  let health = recordChannelResult({}, "d", "played", now);
  health = recordChannelResult(health, "a", "failed", now);
  const options = { group: "Documentary", language: "en", now };
  assert.deepEqual(filterChannels(channels, { ...options, availability: "all" }, health).map(r => r.key), ["d", "a"]);
  assert.deepEqual(filterChannels(channels, { ...options, availability: "available" }, health).map(r => r.key), ["d"]);
  assert.deepEqual(filterChannels(channels, { ...options, availability: "played" }, health).map(r => r.key), ["d"]);
  assert.deepEqual(filterChannels(channels, { language: "unknown", query: "echo", country: "us" }, health).map(r => r.key), ["e"]);
  assert.equal(channelStatus(health.a, now + 11 * 60_000), "untested");
  assert.equal(channelStatus(health.d, now + 25 * 60 * 60_000), "untested");
});

test("only forward-moving, unpaused media confirms playback; a buffer, seek, or missing video does not", () => {
  const snap = (time, extra = {}) => ({ time, ready: 3, paused: false, seeking: false, ...extra });
  let observed = observePlayback(null, snap(0));
  observed = observePlayback(observed, snap(1));
  assert.equal(observed.confirmed, false);
  observed = observePlayback(observed, snap(2));
  assert.equal(observed.confirmed, true);
  for (const sample of [null, snap(2), snap(7, { seeking: true }), snap(3, { paused: true }), snap(3, { ready: 1 })]) {
    assert.equal(observePlayback(observed, sample).confirmed, false);
  }
});
