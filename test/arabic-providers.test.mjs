import assert from "node:assert/strict";
import test from "node:test";
import arabicProviders from "../src/ipc/arabicProviders.js";

const { createProviderRegistry, normalizeProviders, compareVersions, BUILT_IN } = arabicProviders;

/** A store that behaves like the file / localStorage one. */
function memoryStore() {
  const map = new Map();
  return {
    get: (key) => (map.has(key) ? map.get(key) : null),
    set: (key, value) => {
      if (value == null) map.delete(key);
      else map.set(key, value);
    },
    map,
  };
}

const file = (version, providers) => ({ schema: 1, version, providers });

test("the built-in file is valid and carries every provider the app resolves", () => {
  assert.ok(BUILT_IN.version);
  for (const id of ["cinemana", "akwam", "alooytv", "wecima", "mycima", "faselhd", "shahid4u"]) {
    assert.ok(BUILT_IN.providers[id], `${id} is missing`);
    assert.ok(BUILT_IN.providers[id].seeds.length > 0, `${id} has no seed`);
  }
  for (const provider of Object.values(BUILT_IN.providers)) {
    for (const seed of provider.seeds) assert.match(seed, /^https:\/\/[^/]+$/);
  }
});

test("a file that is not a providers file is refused", () => {
  assert.equal(normalizeProviders(null), null);
  assert.equal(normalizeProviders({ schema: 2, providers: {} }), null);
  assert.equal(normalizeProviders({ schema: 1 }), null);
  assert.equal(normalizeProviders(file("1", {})), null);
  // a provider without a usable seed is a typo, not a provider
  assert.equal(normalizeProviders(file("1", { a: { seeds: ["http://x", "not a url"] } })), null);
  // The directory carries domain names only, never executable patterns.
  const ok = normalizeProviders(
    file("2026-12-22.1", {
      a: { seeds: ["https://a.test"], landings: [{ url: "https://l.test/", pattern: "([unclosed" }] },
    }),
  );
  assert.equal(ok, null);
});

test("versions compare as dates, then as revisions", () => {
  assert.ok(compareVersions("2026-12-22.2", "2026-12-22.1") > 0);
  assert.ok(compareVersions("2026-12-21.9", "2026-12-22.1") < 0);
  assert.equal(compareVersions("2026-12-22.1", "2026-12-22.1"), 0);
  assert.ok(Number.isNaN(compareVersions("hotfix", "2026-12-22.1")));
});

test("a newer file is downloaded, stored and used", async () => {
  const store = memoryStore();
  const requests = [];
  const registry = createProviderRegistry({
    store,
    now: () => 1000,
    request: async (url, options) => {
      requests.push({ url, headers: options?.headers || {} });
      return {
        status: 200,
        headers: { etag: '"v2"' },
        body: JSON.stringify(
          file("2026-12-23.1", {
            faselhd: { name: "FaselHD", seeds: ["https://faselhd.new"], enabled: true },
          }),
        ),
      };
    },
    builtIn: file("2026-12-22.1", { faselhd: { seeds: ["https://faselhd.pro"] } }),
  });

  const first = await registry.refresh({ force: true });
  assert.equal(first.ok, true);
  assert.equal(first.updated, true);
  assert.equal(first.source, "remote");
  assert.deepEqual(registry.seedsFor("faselhd"), ["https://faselhd.new"]);
  assert.equal(requests.length, 1);

  // the next check inside the day costs nothing
  const second = await registry.refresh();
  assert.equal(second.checked, false);
  assert.equal(requests.length, 1);

  // a second registry reads the stored file without a request
  const again = createProviderRegistry({ store, now: () => 2000, builtIn: file("2026-12-22.1", { faselhd: { seeds: ["https://faselhd.pro"] } }) });
  assert.deepEqual(again.seedsFor("faselhd"), ["https://faselhd.new"]);
  assert.equal(again.status().source, "remote");
});

test("a server rollback rejects both its data and its ETag", async () => {
  const store = memoryStore();
  const base = file("2026-12-22.1", { faselhd: { seeds: ["https://faselhd.pro"] } });
  store.set("directory", JSON.stringify({
    file: file("2026-12-23.1", { faselhd: { seeds: ["https://faselhd.new"] } }),
    etag: '"new"', checkedAt: 900,
  }));
  let calls = 0;
  const registry = createProviderRegistry({
    store, builtIn: base, now: () => 1000,
    request: async (_url, options) => {
      calls += 1;
      assert.equal(options.headers["If-None-Match"], '"new"');
      return { status: 200, headers: { etag: '"old"' }, body: JSON.stringify(base) };
    },
  });
  assert.deepEqual(registry.seedsFor("faselhd"), ["https://faselhd.new"]);
  const result = await registry.refresh({ force: true });
  assert.equal(result.older, true);
  assert.equal(registry.status().version, "2026-12-23.1");
  const saved = JSON.parse(store.get("directory"));
  assert.equal(saved.etag, '"new"');
  assert.equal(calls, 1);
});

test("an unchanged file answers 304 and keeps the current list", async () => {
  const store = memoryStore();
  let calls = 0;
  const registry = createProviderRegistry({
    store,
    now: () => 1000,
    request: async (url, options) => {
      calls += 1;
      if (options?.headers?.["If-None-Match"] === '"v1"') return { status: 304, body: "" };
      return {
        status: 200,
        headers: { etag: '"v1"' },
        body: JSON.stringify(file("2026-12-22.2", { faselhd: { seeds: ["https://faselhd.pro"] } })),
      };
    },
    builtIn: file("2026-12-22.1", { faselhd: { seeds: ["https://faselhd.pro"] } }),
  });

  await registry.refresh({ force: true });
  const second = await registry.refresh({ force: true });
  assert.equal(second.ok, true);
  assert.equal(second.updated, false);
  assert.equal(second.notModified, true);
  assert.equal(calls, 2);
  assert.deepEqual(registry.seedsFor("faselhd"), ["https://faselhd.pro"]);
});

test("a broken or older file never replaces what works", async () => {
  const store = memoryStore();
  const bodies = [
    "not json at all",
    JSON.stringify(file("2026-12-01.1", { faselhd: { seeds: ["https://old.test"] } })),
    JSON.stringify({ schema: 99, providers: {} }),
  ];
  let index = 0;
  const registry = createProviderRegistry({
    store,
    now: () => 1000,
    request: async () => ({ status: 200, body: bodies[index++] }),
    builtIn: file("2026-12-22.1", { faselhd: { seeds: ["https://faselhd.pro"] } }),
  });

  const broken = await registry.refresh({ force: true });
  assert.equal(broken.ok, false);
  assert.ok(broken.error);
  assert.deepEqual(registry.seedsFor("faselhd"), ["https://faselhd.pro"]);

  const older = await registry.refresh({ force: true });
  assert.equal(older.ok, true);
  assert.equal(older.updated, false);
  assert.equal(older.older, true);
  assert.deepEqual(registry.seedsFor("faselhd"), ["https://faselhd.pro"]);

  const wrongSchema = await registry.refresh({ force: true });
  assert.equal(wrongSchema.ok, false);
  assert.equal(registry.status().source, "built-in");
});

test("a network failure keeps the list and reports it", async () => {
  const registry = createProviderRegistry({
    store: memoryStore(),
    now: () => 1000,
    request: async () => {
      throw new Error("getaddrinfo ENOTFOUND raw.githubusercontent.com");
    },
    builtIn: file("2026-12-22.1", { faselhd: { seeds: ["https://faselhd.pro"] } }),
  });

  const res = await registry.refresh({ force: true });
  assert.equal(res.ok, false);
  assert.match(res.error, /ENOTFOUND/);
  assert.deepEqual(registry.seedsFor("faselhd"), ["https://faselhd.pro"]);
  assert.equal(registry.status().lastError, res.error);
});

test("a stored file older than the one inside the app loses", () => {
  const store = memoryStore();
  store.set(
    "config",
    JSON.stringify(file("2026-12-01.1", { faselhd: { seeds: ["https://stale.test"] } })),
  );
  const registry = createProviderRegistry({
    store,
    builtIn: file("2026-12-22.1", { faselhd: { seeds: ["https://faselhd.pro"] } }),
  });
  assert.deepEqual(registry.seedsFor("faselhd"), ["https://faselhd.pro"]);
  assert.equal(registry.status().source, "built-in");
});

test("a provider can be turned off by the file", () => {
  const registry = createProviderRegistry({
    builtIn: file("2026-12-22.1", {
      a: { seeds: ["https://a.test"], enabled: false },
      b: { seeds: ["https://b.test"] },
    }),
  });
  assert.equal(registry.isEnabled("a"), false);
  assert.equal(registry.isEnabled("b"), true);
  // an unknown provider is not the file's business
  assert.equal(registry.isEnabled("zzz"), true);
});

test("partial, malformed or rolled back directories cannot replace the last good revision", async () => {
  const builtIn = file("2026-12-22.1", { a: { seeds: ["https://a.test"] }, b: { seeds: ["https://b.test"] } });
  let next = { ...builtIn, version: "2026-12-22.4" };
  const registry = createProviderRegistry({ builtIn, request: async () => ({ status: 200, body: JSON.stringify(next) }) });
  assert.ok((await registry.refresh()).updated);
  for (next of [file("2026-12-22.5", { a: builtIn.providers.a }), { ...builtIn, version: "2026-12-22.2" }, { ...builtIn, version: "bad" }, file("2026-12-22.6", { ...builtIn.providers, a: { seeds: ["https://user@private.test"] } })]) {
    assert.equal((await registry.refresh({force:true})).updated, false);
    assert.equal(registry.status().version, "2026-12-22.4");
  }
});
