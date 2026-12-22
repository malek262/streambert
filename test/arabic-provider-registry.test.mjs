import assert from "node:assert/strict";
import test from "node:test";
import { createProviderRegistry, BUILT_IN } from "../src/ipc/arabicProviders.js";
import arabicSources from "../src/ipc/arabicSources.js";

test("invalid revision and partial directories stay rejected after persistence", async () => {
  const map = new Map();
  const store = { get: key => map.get(key) ?? null, set: (key, value) => value == null ? map.delete(key) : map.set(key, value) };
  const base = { schema: 1, version: BUILT_IN.version, providers: BUILT_IN.providers };
  const registry = createProviderRegistry({ store, builtIn: base, now: () => 1234, request: async () => ({status:200,headers:{etag:'"broken"'},body:JSON.stringify({...base,version:"not-a-revision"})}) });
  assert.equal((await registry.refresh({force:true})).ok, false);
  assert.equal(map.has("directory"), false);
  assert.equal(registry.status().source, "built-in");
});

test("server listing and resolution refuse a URL without page authority", async () => {
  let requests = 0;
  const layer = arabicSources.createLayer({
    requirePageIssuer: {},
    http: {
      request: async () => { requests += 1; return { status: 200, headers: {}, body: "" }; },
      getText: async () => { requests += 1; return ""; },
      createCookieJar: () => new Map(),
    },
  });
  const page = { sourceId: "mycima", url: "https://mycima.test/watch/episode" };
  assert.deepEqual(await layer.listArabicServers(page), { ok: false, error: "Unknown watch page" });
  assert.deepEqual(await layer.resolveArabicServer({ ...page, serverId: "vidsharing" }), {
    ok: false,
    error: "Unknown watch page",
  });
  assert.equal(requests, 0);
});

