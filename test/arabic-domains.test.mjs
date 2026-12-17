import assert from "node:assert/strict";
import test from "node:test";
import {
  DEAD_TTL,
  LIVE_TTL,
  SEEDS,
  createDomainResolver,
  isHostFailure,
} from "../src/ipc/arabicDomains.js";

const ok = (url, status = 200) => ({ status, url, headers: {} });

test("classifies only host-level failures as a dead host", () => {
  assert.equal(isHostFailure({ status: 503 }), true);
  assert.equal(isHostFailure({ status: 404 }), false);
  assert.equal(isHostFailure({ status: 403 }), false);
  assert.equal(isHostFailure({ status: 429 }), false);
  assert.equal(isHostFailure({ code: "ENOTFOUND", message: "getaddrinfo ENOTFOUND x" }), true);
  assert.equal(isHostFailure({ code: "ECONNREFUSED" }), true);
  assert.equal(isHostFailure({ message: "timeout" }), true);
  assert.equal(isHostFailure({ message: "too many redirects" }), true);
  assert.equal(isHostFailure(new Error("HTTP 404 from https://x/y")), false);
  assert.equal(isHostFailure(null), false);
});

test("adopts the origin a seed redirects to", async () => {
  const seen = [];
  const domains = createDomainResolver({
    seeds: { faselhd: ["https://faselhd.pro"] },
    request: async (url) => {
      seen.push(url);
      if (url === "https://faselhd.pro/") {
        return ok("https://web121012x.faselhdx.life/");
      }
      throw Object.assign(new Error("getaddrinfo ENOTFOUND"), { code: "ENOTFOUND" });
    },
  });

  assert.equal(await domains.resolveBase("faselhd"), "https://web121012x.faselhdx.life");
  assert.deepEqual(seen, ["https://faselhd.pro/"]);
  assert.equal(domains.knownOrigin("faselhd"), "https://web121012x.faselhdx.life");
});

test("health-checks a stored origin and re-probes the seeds when it fails", async () => {
  const seen = [];
  const stored = { wecima: "https://wecima.energy" };
  const domains = createDomainResolver({
    seeds: { wecima: ["https://wecima.digital"] },
    store: {
      get: (key) => stored[key] ?? null,
      set: (key, value) => {
        stored[key] = value;
      },
    },
    request: async (url) => {
      seen.push(url);
      if (url === "https://wecima.energy/") {
        throw Object.assign(new Error("connect ECONNREFUSED"), { code: "ECONNREFUSED" });
      }
      if (url === "https://wecima.digital/") return ok("https://wecima.energy/");
      throw new Error("unexpected");
    },
  });

  assert.equal(await domains.resolveBase("wecima"), "https://wecima.energy");
  // the stored origin was checked first, then the seed
  assert.deepEqual(seen, ["https://wecima.energy/", "https://wecima.digital/"]);
});

test("never poisons a host for an answer it did send", async () => {
  let attempts = 0;
  const domains = createDomainResolver({
    seeds: { shahid4u: ["https://shahid4u.top"] },
    request: async (url) => {
      attempts += 1;
      return ok(url, 403);
    },
  });

  assert.equal(await domains.resolveBase("shahid4u"), null);
  assert.equal(attempts, 1);
  assert.equal(domains.isDead("shahid4u", "https://shahid4u.top"), false);
});

test("poisons a 5xx host and skips it until the cooldown expires", async () => {
  let clock = 1_000_000;
  const domains = createDomainResolver({
    now: () => clock,
    seeds: { akwam: ["https://akwam.ss", "https://akwam-mirror.test"] },
    request: async (url) => {
      if (url === "https://akwam.ss/") return ok(url, 522);
      return ok(url);
    },
  });

  assert.equal(await domains.resolveBase("akwam"), "https://akwam-mirror.test");
  assert.equal(domains.isDead("akwam", "https://akwam.ss"), true);

  // still skipped inside the cooldown
  clock += DEAD_TTL - 1;
  assert.equal(await domains.resolveBase("akwam"), "https://akwam-mirror.test");

  // and usable again afterwards
  clock += 2;
  assert.equal(await domains.resolveBase("akwam"), "https://akwam-mirror.test");
});

test("trusts a probed origin until its TTL runs out", async () => {
  let clock = 5_000_000;
  let probes = 0;
  const domains = createDomainResolver({
    now: () => clock,
    seeds: { cinemana: ["https://cinamana.online"] },
    request: async (url) => {
      probes += 1;
      return ok(url);
    },
  });

  assert.equal(await domains.resolveBase("cinemana"), "https://cinamana.online");
  assert.equal(probes, 1);

  clock += LIVE_TTL - 1;
  assert.equal(await domains.resolveBase("cinemana"), "https://cinamana.online");
  assert.equal(probes, 1, "a fresh origin is not probed again");

  clock += 2;
  assert.equal(await domains.resolveBase("cinemana"), "https://cinamana.online");
  assert.equal(probes, 2, "a stale origin is health-checked again");
});

test("keeps seeds that only redirect, never a versioned host as the fixed base", () => {
  assert.equal(SEEDS.faselhd[0], "https://faselhd.pro");
  assert.equal(SEEDS.wecima[0], "https://wecima.digital");
  assert.equal(SEEDS.mycima[0], "https://mycima.directory");
  // shahid4u.top answers 200 but is a stale mirror without the catalogue.
  assert.ok(!SEEDS.shahid4u.includes("https://shahid4u.top"));
  assert.equal(SEEDS.shahid4u[0], "https://shiid4u.here");
  // Akwam's other TLD redirects to the live host.
  assert.deepEqual(SEEDS.akwam, ["https://akwam.ss", "https://akwam.net"]);
  // The old alooy seed lands on a landing page, never the catalogue.
  assert.ok(!SEEDS.alooytv.includes("https://bt.alooy-tv.xyz"));
  for (const seeds of Object.values(SEEDS)) {
    for (const seed of seeds) assert.match(seed, /^https:\/\/[^/]+$/);
  }
});

test("discovers the current host from a landing page when no seed answers", async () => {
  const seen = [];
  const domains = createDomainResolver({
    seeds: { alooytv: ["https://n.alooytv18.xyz"] },
    landings: {
      alooytv: {
        url: "https://ilooytv.com/",
        pattern: /https?:\/\/(?:[a-z0-9-]+\.)?alooytv\d+\.xyz/gi,
        prefer: /^https?:\/\/n\./i,
      },
    },
    request: async (url) => {
      seen.push(url);
      if (url === "https://n.alooytv18.xyz/") {
        throw Object.assign(new Error("getaddrinfo ENOTFOUND"), { code: "ENOTFOUND" });
      }
      if (url === "https://ilooytv.com/") {
        return {
          status: 200,
          url,
          headers: {},
          body: '<a href="https://alooytv19.xyz/">old</a><a href="https://n.alooytv19.xyz/">new</a>',
        };
      }
      if (url === "https://n.alooytv19.xyz/") return ok(url);
      throw Object.assign(new Error("getaddrinfo ENOTFOUND"), { code: "ENOTFOUND" });
    },
  });

  assert.equal(await domains.resolveBase("alooytv"), "https://n.alooytv19.xyz");
  assert.deepEqual(seen, [
    "https://n.alooytv18.xyz/",
    "https://ilooytv.com/",
    "https://n.alooytv19.xyz/",
  ]);
});
