import assert from "node:assert/strict";
import test from "node:test";
import {
  providerIsUsable,
  sortProviders,
  sortSources,
} from "../src/utils/embedwaveSort.mjs";

const provider = (id, extra = {}) => ({
  id,
  name: id,
  status: "ok",
  count: 1,
  bestResolution: 1080,
  latencyMs: 1000,
  ...extra,
});

test("a provider with a playable file is usable, anything else is not", () => {
  assert.equal(providerIsUsable(provider("a")), true);
  assert.equal(providerIsUsable(provider("a", { count: 0 })), false);
  assert.equal(providerIsUsable(provider("a", { status: "timeout" })), false);
  assert.equal(providerIsUsable(provider("a", { status: "pending" })), false);
  assert.equal(providerIsUsable(provider("a", { unavailable: true })), false);
  assert.equal(providerIsUsable(null), false);
});

test("providers are ordered by quality first, then by speed", () => {
  const sorted = sortProviders([
    provider("fast-720", { bestResolution: 720, latencyMs: 120 }),
    provider("slow-4k", { bestResolution: 2160, latencyMs: 3900 }),
    provider("mid-1080", { bestResolution: 1080, latencyMs: 800 }),
    provider("fast-1080", { bestResolution: 1080, latencyMs: 300 }),
  ]);
  assert.deepEqual(
    sorted.map((entry) => entry.id),
    ["slow-4k", "fast-1080", "mid-1080", "fast-720"],
  );
});

test("servers without a playable file sink below every usable one", () => {
  const sorted = sortProviders([
    provider("dead", { status: "error", count: 0, bestResolution: null }),
    provider("empty", { status: "empty", count: 0, bestResolution: null }),
    provider("pending", { status: "pending", count: 0, bestResolution: null }),
    provider("slow-4k", { bestResolution: 2160, latencyMs: 3900 }),
    provider("cooling", { status: "cooldown", unavailable: true, count: 0 }),
  ]);
  assert.equal(sorted[0].id, "slow-4k");
  assert.deepEqual(
    sorted.slice(1).map((entry) => entry.id).sort(),
    ["cooling", "dead", "empty", "pending"],
  );
});

test("equal quality and equal speed fall back to file count, then name", () => {
  const sorted = sortProviders([
    provider("b", { count: 2 }),
    provider("a", { count: 2 }),
    provider("c", { count: 9 }),
  ]);
  assert.deepEqual(
    sorted.map((entry) => entry.id),
    ["c", "a", "b"],
  );
});

test("a provider that never reported a latency is ranked last among equals", () => {
  const sorted = sortProviders([
    provider("unknown", { latencyMs: null }),
    provider("measured", { latencyMs: 4000 }),
  ]);
  assert.deepEqual(
    sorted.map((entry) => entry.id),
    ["measured", "unknown"],
  );
});

test("sorting never mutates the list it was given", () => {
  const list = [provider("b", { bestResolution: 720 }), provider("a")];
  const before = list.map((entry) => entry.id);
  sortProviders(list);
  assert.deepEqual(
    list.map((entry) => entry.id),
    before,
  );
  assert.deepEqual(sortProviders(null), []);
  assert.deepEqual(sortProviders(undefined), []);
});

test("files are ordered playable first, then sharper, then larger", () => {
  const sorted = sortSources([
    { id: "page", playable: false, resolution: 2160, sizeGB: 9 },
    { id: "720", playable: true, resolution: 720, sizeGB: 1 },
    { id: "1080-small", playable: true, resolution: 1080, sizeGB: 1.2 },
    { id: "1080-big", playable: true, resolution: 1080, sizeGB: 4.5 },
  ]);
  assert.deepEqual(
    sorted.map((entry) => entry.id),
    ["1080-big", "1080-small", "720", "page"],
  );
});

test("files without a resolution or a size keep a stable alphabetical order", () => {
  const sorted = sortSources([
    { id: "b", playable: true, label: "Stream B" },
    { id: "a", playable: true, label: "Stream A" },
  ]);
  assert.deepEqual(
    sorted.map((entry) => entry.id),
    ["a", "b"],
  );
  assert.deepEqual(sortSources(null), []);
});
