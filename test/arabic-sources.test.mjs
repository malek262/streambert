import assert from "node:assert/strict";
import test from "node:test";
import arabicSources from "../src/ipc/arabicSources.js";
import { createDomainResolver } from "../src/ipc/arabicDomains.js";
import { createCache } from "../src/ipc/arabicCache.js";

const { createLayer } = arabicSources;

// ── Stub HTTP layer ─────────────────────────────────────────────────────────
// Mirrors the surface the resolver layer uses: request / postForm / postJson,
// a cookie jar factory and the User-Agent constant.

function stubHttp(handler) {
  const calls = [];
  const respond = async (url, opts = {}) => {
    calls.push({
      url,
      method: opts.method || "GET",
      body: opts.body ?? null,
      headers: opts.headers || {},
    });
    const res = await handler(url, opts);
    if (!res) return { status: 404, headers: {}, body: "", url };
    return {
      status: res.status ?? 200,
      headers: res.headers ?? {},
      body: res.body ?? "",
      url: res.url ?? url,
    };
  };
  return {
    USER_AGENT: "stub-ua",
    createCookieJar: () => new Map(),
    request: (url, opts) => respond(url, opts),
    postForm: (url, form, opts = {}) =>
      respond(url, { ...opts, method: "POST", body: new URLSearchParams(form).toString() }),
    postJson: (url, payload, opts = {}) =>
      respond(url, { ...opts, method: "POST", body: JSON.stringify(payload) }),
    calls,
  };
}

const fixedDomains = (base) => ({
  seedsFor: () => [base],
  resolveBase: async () => base,
  remember: () => {},
  markDead: () => {},
  isDead: () => false,
  knownOrigin: () => base,
});

const fastLayer = (options) => createLayer({ sleep: async () => {}, ...options });

// ── searchAll ───────────────────────────────────────────────────────────────

test("searchAll runs every query and merges the results", async () => {
  const layer = fastLayer({ http: stubHttp(() => null) });
  const asked = [];
  const hits = await layer.searchAll(["a", "b", "c"], async (query) => {
    asked.push(query);
    return [{ url: `https://site.test/${query}`, title: query }];
  });

  assert.deepEqual([...asked].sort(), ["a", "b", "c"]);
  assert.equal(hits.length, 3);
});

test("searchAll keeps the other queries when one fails", async () => {
  const layer = fastLayer({ http: stubHttp(() => null) });
  const hits = await layer.searchAll(["a", "b"], async (query) => {
    if (query === "a") {
      const error = new Error("HTTP 404 from https://site.test");
      error.status = 404;
      throw error;
    }
    return [{ url: "https://site.test/b", title: "b" }];
  });
  assert.deepEqual(hits.map((hit) => hit.title), ["b"]);
});

test("searchAll surfaces a host-level failure when nothing was found", async () => {
  const layer = fastLayer({ http: stubHttp(() => null) });
  await assert.rejects(
    () =>
      layer.searchAll(["a", "b"], async () => {
        throw Object.assign(new Error("connect ECONNREFUSED"), { code: "ECONNREFUSED" });
      }),
    /ECONNREFUSED/,
  );
});

// ── withBase ────────────────────────────────────────────────────────────────

test("a 404 on one post never poisons the host", async () => {
  const dead = [];
  const base = "https://site.test";
  const http = stubHttp((url) => (url === `${base}/` ? { status: 200 } : null));
  const domains = {
    ...fixedDomains(base),
    markDead: (sourceId, origin) => dead.push(origin),
  };
  const layer = fastLayer({ http, domains });
  const ctx = layer.createContext({}, "site");

  await assert.rejects(
    () =>
      layer.withBase("site", ctx, async () => {
        const error = new Error("HTTP 404 from https://site.test/post");
        error.status = 404;
        throw error;
      }),
    /404/,
  );
  assert.deepEqual(dead, []);
  assert.equal(ctx.base, base);
});

test("a host-level failure moves to the next seed", async () => {
  const dead = [];
  const http = stubHttp((url) => {
    if (url === "https://old.test/") return { status: 200 };
    if (url === "https://new.test/") return { status: 200 };
    return null;
  });
  const domains = createDomainResolver({
    request: http.request,
    seeds: { site: ["https://old.test", "https://new.test"] },
  });
  const marked = [];
  const tracking = {
    ...domains,
    markDead: (sourceId, origin, reason) => {
      marked.push(origin);
      domains.markDead(sourceId, origin, reason);
    },
  };
  const layer = fastLayer({ http, domains: tracking });
  const ctx = layer.createContext({}, "site");

  const result = await layer.withBase("site", ctx, async () => {
    if (ctx.base === "https://old.test") {
      throw Object.assign(new Error("connect ECONNREFUSED"), { code: "ECONNREFUSED" });
    }
    return ctx.base;
  });

  assert.equal(result, "https://new.test");
  assert.deepEqual(marked, ["https://old.test"]);
  assert.equal(dead.length, 0);
});

// ── selection ───────────────────────────────────────────────────────────────

test("select drops rows without an absolute URL", () => {
  const layer = fastLayer({ http: stubHttp(() => null) });
  const ctx = layer.createContext({}, "site");
  const selection = layer.select(
    [
      { url: null, title: "مسلسل باب الحارة الموسم الأول – الحلقة 1" },
      { url: "null", title: "مسلسل باب الحارة الموسم الأول – الحلقة 1" },
      { url: "https://site.test/1", title: "مسلسل باب الحارة الموسم الأول – الحلقة 1" },
    ],
    ["باب الحارة"],
    { type: "tv", season: 1, episode: 1, groupByBase: true },
    ctx,
  );

  assert.equal(selection.picked.url, "https://site.test/1");
});

test("the picker keeps the provider kind and season, and the retry queue is built once", () => {
  const layer = fastLayer({ http: stubHttp(() => null) });
  const ctx = layer.createContext({}, "site");
  const candidates = [
    { url: "https://site.test/s1", title: "مسلسل باب الحارة", kind: "seasons", season: 1 },
    { url: "https://site.test/s1b", title: "مسلسل باب الحارة", kind: "seasons", season: 1 },
  ];

  const first = layer.select(
    candidates,
    ["باب الحارة"],
    { type: "tv", groupByBase: true },
    ctx,
  );
  assert.equal(first.picked.url, "https://site.test/s1");

  const queue = ctx.alternates;
  assert.equal(queue.length, 1);
  assert.equal(queue[0].url, "https://site.test/s1b");
  // the provider's own kind and the season must survive the round trip
  assert.equal(queue[0].kind, "seasons");
  assert.equal(queue[0].season, 1);
  assert.equal(queue[0].type, "tv");

  // A retry re-runs select() with the single candidate: the queue must stay.
  const second = layer.select(
    [candidates[1]],
    ["باب الحارة"],
    { type: "tv", groupByBase: true },
    ctx,
  );
  assert.equal(second.picked.url, "https://site.test/s1b");
  assert.deepEqual(ctx.alternates, queue);
});

test("a contradicting season or episode never enters the retry queue", () => {
  const layer = fastLayer({ http: stubHttp(() => null) });
  const ctx = layer.createContext({}, "site");
  const selection = layer.select(
    [
      {
        url: "https://site.test/s1",
        title: "مسلسل باب الحارة الموسم الأول – الحلقة 1",
        kind: "seasons",
        season: 1,
      },
      {
        url: "https://site.test/s2",
        title: "مسلسل باب الحارة الموسم الثاني – الحلقة 1",
        kind: "seasons",
        season: 2,
      },
    ],
    ["باب الحارة"],
    { type: "tv", season: 1, episode: 1, groupByBase: true },
    ctx,
  );

  assert.equal(selection.picked.url, "https://site.test/s1");
  assert.deepEqual(ctx.alternates, []);
});

test("a retry never lands on a contradicting season or episode", () => {
  const layer = fastLayer({ http: stubHttp(() => null) });
  const alternates = [
    { url: "https://site.test/s2", title: "مسلسل باب الحارة الموسم الثاني – الحلقة 1", score: 0.9 },
    { url: "https://site.test/s1e1", title: "مسلسل باب الحارة الموسم الأول – الحلقة 1", score: 0.8 },
    { url: "https://site.test/s1e2", title: "مسلسل باب الحارة الموسم الأول – الحلقة 2", score: 0.7 },
    { url: "https://site.test/weak", title: "مسلسل آخر", score: 0.2 },
  ];

  const next = layer.pickNextAlternate(alternates, new Set(), {
    type: "tv",
    season: 1,
    episode: 1,
  });
  assert.equal(next.url, "https://site.test/s1e1");

  const tried = new Set(["https://site.test/s1e1"]);
  assert.equal(
    layer.pickNextAlternate(alternates, tried, { type: "tv", season: 1, episode: 1 }),
    null,
  );
});

test("a per-episode page only matches its own episode", () => {
  const layer = fastLayer({ http: stubHttp(() => null) });
  assert.equal(
    layer.matchesEpisode({ title: "مسلسل باب الحارة الموسم الأول – الحلقة 1" }, 1, 1),
    true,
  );
  assert.equal(
    layer.matchesEpisode({ title: "مسلسل باب الحارة الموسم الأول – الحلقة 2" }, 1, 1),
    false,
  );
  assert.equal(
    layer.matchesEpisode({ title: "مسلسل باب الحارة الموسم الثاني – الحلقة 1" }, 1, 1),
    false,
  );
  assert.equal(layer.matchesEpisode({ title: "مسلسل باب الحارة" }, 1, 1), false);
});

// ── verifyStream ────────────────────────────────────────────────────────────

test("a redirecting MP4 is followed before it is called dead", async () => {
  const http = stubHttp((url, opts) => {
    if (opts.method === "HEAD") return { status: 302, headers: { location: url } };
    if (opts.headers?.Range) return { status: 206 };
    return null;
  });
  const layer = fastLayer({ http });
  const ctx = layer.createContext({}, "site");

  assert.equal(await layer.verifyStream({ kind: "mp4", url: "https://cdn.test/a.mp4" }, ctx), true);
});

test("a redirect is dead when the player refuses to follow it", async () => {
  const http = stubHttp((url, opts) => {
    if (opts.method === "HEAD") return { status: 302, headers: { location: "https://decoy.test/x.mp4" } };
    if (opts.headers?.Range) return { status: 302, headers: { location: "https://decoy.test/x.mp4" } };
    return null;
  });
  const layer = fastLayer({ http });
  const ctx = layer.createContext({}, "site");

  assert.equal(
    await layer.verifyStream(
      { kind: "mp4", url: "https://cdn.test/a.mp4", followRedirects: false },
      ctx,
    ),
    false,
  );
});

test("an HLS stream is only alive when its first segment is served", async () => {
  const master = "#EXTM3U\n#EXT-X-STREAM-INF:BANDWIDTH=1\nhttps://cdn.test/v.m3u8\n";
  const variant = "#EXTM3U\n#EXTINF:6,\nhttps://cdn.test/s1.ts\n";
  const layer = (segmentStatus) =>
    fastLayer({
      http: stubHttp((url) => {
        if (url === "https://cdn.test/m.m3u8") return { body: master };
        if (url === "https://cdn.test/v.m3u8") return { body: variant };
        if (url === "https://cdn.test/s1.ts") return { status: segmentStatus };
        return null;
      }),
    });

  const ctx = layer(206).createContext({}, "site");
  assert.equal(
    await layer(206).verifyStream({ kind: "m3u8", url: "https://cdn.test/m.m3u8" }, ctx),
    true,
  );

  const deadCtx = layer(403).createContext({}, "site");
  assert.equal(
    await layer(403).verifyStream({ kind: "m3u8", url: "https://cdn.test/m.m3u8" }, deadCtx),
    false,
  );
});

// ── Cinemana ────────────────────────────────────────────────────────────────

const cinemanaBase = "https://cinamana.online";
const proxy = (target) => `${cinemanaBase}/cinema-stream?url=${encodeURIComponent(target)}`;

function cinemanaHttp() {
  const exact = {
    document: {
      id: "2431225",
      title: "مسلسل Breaking Bad الموسم الأول – الحلقة 1",
      url: `${cinemanaBase}/watch=2431225/`,
      image: null,
    },
  };
  const filler = Array.from({ length: 48 }, (_, i) => ({
    document: {
      id: String(1000 + i),
      title: `مسلسل آخر ${i} الموسم الخامس – الحلقة ${i + 1}`,
      url: `${cinemanaBase}/watch=${1000 + i}/`,
      image: null,
    },
  }));
  return stubHttp((url, opts) => {
    if (url === `${cinemanaBase}/`) return { status: 200 };
    if (url.endsWith("/wp-admin/admin-ajax.php")) {
      const form = new URLSearchParams(opts.body || "");
      const query = form.get("q") || "";
      const page = Number(form.get("page") || 1);
      if (query.includes("الموسم")) {
        return { body: JSON.stringify({ found: 1, hits: [exact] }) };
      }
      if (query === "Breaking Bad") {
        return {
          body: JSON.stringify({
            found: 49,
            hits: page === 1 ? filler : [exact],
          }),
        };
      }
      return { body: JSON.stringify({ found: 0, hits: [] }) };
    }
    if (url.endsWith("/Server.php")) {
      return {
        body: 'const masterUrl = "https://master.c.scdns.io/stream/v2/abc/master.m3u8";',
      };
    }
    if (url.includes("/cinema-stream?url=")) {
      const target = new URL(url).searchParams.get("url");
      if (target.endsWith("master.m3u8")) {
        return {
          body: `#EXTM3U\n#EXT-X-STREAM-INF:BANDWIDTH=1\n${proxy(
            "https://master.c.scdns.io/stream/v2/abc/variant.m3u8",
          )}\n`,
        };
      }
      if (target.endsWith("variant.m3u8")) {
        return {
          body: `#EXTM3U\n#EXTINF:6,\n${proxy(
            "https://master.c.scdns.io/stream/v2/abc/seg1.ts",
          )}\n`,
        };
      }
      return { status: 206 };
    }
    return null;
  });
}

test("Cinemana paginates, picks the exact episode and plays through the site's proxy", async () => {
  const http = cinemanaHttp();
  const layer = fastLayer({ http, domains: fixedDomains(cinemanaBase) });

  const res = await layer.resolveArabicSource({
    sourceId: "cinemana",
    type: "tv",
    title: "Breaking Bad",
    originalTitle: "Breaking Bad",
    year: 2008,
    season: 1,
    episode: 1,
  });

  assert.equal(res.ok, true);
  assert.equal(res.kind, "m3u8");
  // the raw CDN URL is IP-bound: the resolved stream goes through /cinema-stream
  assert.equal(
    res.url,
    proxy("https://master.c.scdns.io/stream/v2/abc/master.m3u8"),
  );
  assert.equal(res.matched.id, "2431225");

  // the bare title is paged, and the season-qualified query is an addition
  const searches = http.calls.filter((call) => call.url.endsWith("/wp-admin/admin-ajax.php"));
  assert.ok(searches.some((call) => /page=2/.test(call.body || "")), "page 2 was requested");
  assert.ok(
    searches.some((call) => /الموسم/.test(decodeURIComponent(call.body || ""))),
    "the qualified query was sent as well",
  );
});

// ── Akwam ───────────────────────────────────────────────────────────────────

const akwamBase = "https://akwam.ss";

function akwamHttp({ search = "match" } = {}) {
  return stubHttp((url) => {
    if (url.startsWith(`${akwamBase}/search?q=`)) {
      return {
        body:
          search === "match"
            ? `<h3 class="entry-title"><a href="${akwamBase}/series/59/breaking-bad-الموسم-الاول">Breaking Bad الموسم الاول</a></h3>`
            : `<h3 class="entry-title"><a href="${akwamBase}/series/77/another-show-الموسم-الثاني">Another Show الموسم الثاني</a></h3>`,
      };
    }
    if (url === `${akwamBase}/sitemap.xml`) {
      return {
        body: `<sitemapindex>
          <sitemap><loc>${akwamBase}/sitemap/series-0.xml</loc></sitemap>
          <sitemap><loc>${akwamBase}/sitemap/movies-0.xml</loc></sitemap>
          <sitemap><loc>${akwamBase}/sitemap/episodes-0.xml</loc></sitemap>
        </sitemapindex>`,
      };
    }
    if (url === `${akwamBase}/sitemap/series-0.xml`) {
      return {
        body: `<urlset>
          <url><loc>${akwamBase}/series/59/breaking-bad-الموسم-الاول</loc>
            <image:image><image:title>Breaking Bad الموسم الاول</image:title></image:image></url>
          <url><loc>${akwamBase}/series/60/breaking-bad-الموسم-الثاني</loc>
            <image:image><image:title>Breaking Bad الموسم الثاني</image:title></image:image></url>
          <url><loc>${akwamBase}/series/2068/bangkok-breaking-الموسم-الاول</loc>
            <image:image><image:title>Bangkok Breaking الموسم الاول</image:title></image:image></url>
        </urlset>`,
      };
    }
    if (url.includes("/series/59/")) {
      return {
        body: `<a href="${akwamBase}/episode/501/breaking-bad-الموسم-الاول-الحلقة-1">الحلقة 1</a>
               <a href="${akwamBase}/episode/502/breaking-bad-الموسم-الاول-الحلقة-2">الحلقة 2</a>`,
      };
    }
    if (url.includes("/episode/501/")) {
      return {
        body: `<a href="${akwamBase}/watch/9001/501/breaking-bad-s01e01">مشاهدة</a>`,
      };
    }
    if (url.includes("/watch/9001/")) {
      return {
        body: `<script type="application/ld+json">{"@type":"VideoObject","contentUrl":"https://s301d1.downet.net/download/tok/hash/Breaking.Bad.S01E01.1080p.mp4"}</script>`,
      };
    }
    if (url.startsWith("https://s301d1.downet.net/")) {
      return { status: 206 };
    }
    return null;
  });
}

test("Akwam uses the search first and skips the sitemap when it already has the season", async () => {
  const http = akwamHttp();
  const layer = fastLayer({
    http,
    domains: fixedDomains(akwamBase),
    cache: createCache(),
  });

  const res = await layer.resolveArabicSource({
    sourceId: "akwam",
    type: "tv",
    title: "Breaking Bad",
    originalTitle: "Breaking Bad",
    year: 2008,
    season: 1,
    episode: 1,
  });

  assert.equal(res.ok, true);
  assert.equal(res.kind, "mp4");
  assert.match(res.url, /^https:\/\/s301d1\.downet\.net\/.*Breaking\.Bad\.S01E01\.1080p\.mp4$/);
  assert.ok(http.calls.some((call) => call.url.includes("/search?q=")));
  assert.equal(
    http.calls.some((call) => call.url.includes("/sitemap/")),
    false,
    "no sitemap when the search already has the season",
  );
});

test("Akwam falls back to the cached sitemap index when the search has no season", async () => {
  const http = akwamHttp({ search: "other" });
  const layer = fastLayer({
    http,
    domains: fixedDomains(akwamBase),
    cache: createCache(),
  });
  const args = {
    sourceId: "akwam",
    type: "tv",
    title: "Breaking Bad",
    originalTitle: "Breaking Bad",
    year: 2008,
    season: 1,
    episode: 1,
  };

  const res = await layer.resolveArabicSource(args);
  assert.equal(res.ok, true);
  assert.equal(res.kind, "mp4");
  assert.match(res.url, /Breaking\.Bad\.S01E01\.1080p\.mp4$/);
  assert.equal(
    http.calls.filter((call) => call.url.includes("/sitemap/series-0.xml")).length,
    1,
  );

  await layer.resolveArabicSource(args);
  assert.equal(
    http.calls.filter((call) => call.url.includes("/sitemap/series-0.xml")).length,
    1,
    "the index is cached for a day",
  );
});

// ── AlooyTV ─────────────────────────────────────────────────────────────────

const alooyBase = "https://bt.alooy-tv.xyz";

test("AlooyTV searches its autocomplete endpoint and forces the media type of its MP4", async () => {
  const http = stubHttp((url) => {
    if (url.startsWith(`${alooyBase}/home/autocompleteajax?term=`)) {
      return {
        body: JSON.stringify([
          { title: "فيلم Oppenheimer 2023 مترجم", type: "Movie", url: `${alooyBase}/watch/abc123.html` },
        ]),
      };
    }
    if (url === `${alooyBase}/watch/abc123.html`) {
      return {
        body: `<video><source src="https://vid1.zvde-dsn-01.xyz/a/oppenheimer.jpg"></video>`,
      };
    }
    if (url.startsWith("https://vid1.zvde-dsn-01.xyz/")) {
      // a real MP4 served as image/jpeg
      return { status: 200, headers: { "content-type": "image/jpeg" } };
    }
    return null;
  });
  const layer = fastLayer({ http, domains: fixedDomains(alooyBase) });

  const res = await layer.resolveArabicSource({
    sourceId: "alooytv",
    type: "movie",
    title: "Oppenheimer",
    originalTitle: "Oppenheimer",
    year: 2023,
  });

  assert.equal(res.ok, true);
  assert.equal(res.contentType, "video/mp4");
  assert.equal(res.followRedirects, false);
  assert.equal(res.headers.Referer, `${alooyBase}/`);
  // The site renders its search page with JavaScript; `/?s=` answers with the
  // homepage, so the catalogue endpoint is the only search that works.
  assert.equal(http.calls.some((call) => call.url.includes("/?s=")), false);
  assert.ok(http.calls.some((call) => call.url.includes("/home/autocompleteajax?term=")));
});

test("AlooyTV keeps other seasons out of the picker", async () => {
  const http = stubHttp((url) => {
    if (url.startsWith(`${alooyBase}/home/autocompleteajax?term=`)) {
      return {
        body: JSON.stringify([
          { title: "مسلسل لعبة الحبار ج1 مترجم", type: "TV-Series", url: `${alooyBase}/watch/s1a.html` },
          { title: "مسلسل لعبة الحبار ج1 مدبلج", type: "TV-Series", url: `${alooyBase}/watch/s1b.html` },
          { title: "مسلسل لعبة الحبار ج2 مترجم", type: "TV-Series", url: `${alooyBase}/watch/s2.html` },
          { title: "مسلسل لعبة الحبار ج3 مترجم", type: "TV-Series", url: `${alooyBase}/watch/s3.html` },
        ]),
      };
    }
    return null;
  });
  const layer = fastLayer({ http, domains: fixedDomains(alooyBase) });

  const res = await layer.resolveArabicSource({
    sourceId: "alooytv",
    type: "tv",
    title: "لعبة الحبار",
    originalTitle: "Squid Game",
    season: 1,
    episode: 1,
  });

  assert.equal(res.needsPicker, true);
  assert.deepEqual(
    res.candidates.map((candidate) => candidate.url).sort(),
    [`${alooyBase}/watch/s1a.html`, `${alooyBase}/watch/s1b.html`],
  );
});

test("a dead stream retries the next ranked title of the same provider", async () => {
  const http = stubHttp((url) => {
    if (url.startsWith(`${alooyBase}/home/autocompleteajax?term=`)) {
      return {
        body: JSON.stringify([
          { title: "فيلم Oppenheimer 2023 مترجم", type: "Movie", url: `${alooyBase}/watch/dead.html` },
          {
            title: "فيلم Oppenheimer 2023 مترجم نسخة ثانية",
            type: "Movie",
            url: `${alooyBase}/watch/good.html`,
          },
        ]),
      };
    }
    if (url === `${alooyBase}/watch/dead.html`) {
      return { body: `<video><source src="https://cdn.test/dead.mp4"></video>` };
    }
    if (url === `${alooyBase}/watch/good.html`) {
      return { body: `<video><source src="https://cdn.test/good.mp4"></video>` };
    }
    if (url === "https://cdn.test/dead.mp4") return { status: 404 };
    if (url === "https://cdn.test/good.mp4") return { status: 206 };
    return null;
  });
  const layer = fastLayer({ http, domains: fixedDomains(alooyBase) });

  const res = await layer.resolveArabicSource({
    sourceId: "alooytv",
    type: "movie",
    title: "Oppenheimer",
    originalTitle: "Oppenheimer",
    year: 2023,
  });

  assert.equal(res.ok, true);
  assert.equal(res.url, "https://cdn.test/good.mp4");
  assert.ok(http.calls.some((call) => call.url === `${alooyBase}/watch/good.html`));
});

// ── Wecima ──────────────────────────────────────────────────────────────────

test("Wecima uses the nonce live search, the REST fallback and the official server", async () => {
  const base = "https://wecima.energy";
  const playerUrl = "https://mycima-my.com/?edn_player=1abc";
  const http = stubHttp((url, opts) => {
    if (url === `${base}/`) {
      return {
        body: `var WecimaPro = {"ajax":"${base}/wp-admin/admin-ajax.php","nonce":"64793ae399"};`,
      };
    }
    if (url.startsWith(`${base}/wp-json/wp/v2/search`)) {
      return { body: JSON.stringify([{ id: 1, title: "مشاهدة فيلم Oppenheimer 2023 مترجم", url: `${base}/oppenheimer/` }]) };
    }
    if (url === `${base}/wp-admin/admin-ajax.php`) {
      const form = new URLSearchParams(opts.body || "");
      assert.equal(form.get("action"), "wecima_live_search");
      assert.equal(form.get("nonce"), "64793ae399");
      return {
        body: JSON.stringify({
          success: true,
          data: {
            items: [
              {
                id: 1,
                title: "مشاهدة فيلم Oppenheimer 2023 مترجم",
                url: `${base}/oppenheimer/`,
                image: null,
                year: "2023",
                quality: "1080p",
              },
            ],
          },
        }),
      };
    }
    if (url === `${base}/oppenheimer/`) {
      assert.equal(opts.headers?.Referer, `${base}/`);
      return { body: `<div class="watch-servers"><li data-watch="${playerUrl}">سيرفر 1</li></div>` };
    }
    if (url === playerUrl) {
      assert.equal(opts.headers?.Referer, `${base}/`);
      return { body: `const videoUrl = "https://cdn.test/master.m3u8";` };
    }
    if (url === "https://cdn.test/master.m3u8") {
      return { body: "#EXTM3U\n#EXTINF:6,\nhttps://cdn.test/s1.ts\n" };
    }
    if (url === "https://cdn.test/s1.ts") return { status: 206 };
    return null;
  });
  const layer = fastLayer({ http, domains: fixedDomains(base) });

  const res = await layer.resolveArabicSource({
    sourceId: "wecima",
    type: "movie",
    title: "Oppenheimer",
    originalTitle: "Oppenheimer",
    year: 2023,
  });

  assert.equal(res.ok, true);
  assert.equal(res.url, "https://cdn.test/master.m3u8");

  const queries = http.calls
    .filter((call) => call.url.endsWith("/wp-admin/admin-ajax.php"))
    .map((call) => new URLSearchParams(call.body || "").get("q"));
  // AND-style search: a year or season-qualified query returns nothing
  assert.ok(queries.length > 0);
  assert.ok(queries.every((query) => !/2023|الموسم/.test(query)), queries.join(" | "));
  assert.ok(queries.includes("Oppenheimer"));
});

// ── Mycima ──────────────────────────────────────────────────────────────────

test("Mycima searches through POST /filtering/, lists the season over AJAX and resolves govid", async () => {
  const base = "https://mycima.directory";
  const episode31 = `${base}/مسلسل-باب-الحارة-13-الحلقة-31/`;
  const episode30 = `${base}/مسلسل-باب-الحارة-13-الحلقة-30/`;
  const ajaxBase = `${base}/wp-content/themes/mycima/Ajaxt/`;
  const embedUrl = "https://govid.live/e/200654/?pic=aHR0cHM6Ly9teWNpbWEucGFnZS8=";
  const http = stubHttp((url, opts) => {
    if (url === `${base}/filtering/`) {
      const form = new URLSearchParams(opts.body || "");
      assert.ok(form.get("keywords"));
      return {
        body: `<div class="BlocksHolder" id="MainFiltar">
          <div class="GridItem"><div class="Thumb--GridItem">
            <a href="${episode31}" title="مسلسل باب الحارة 13 الحلقة 31"><strong>مسلسل باب الحارة 13 الحلقة 31</strong></a>
          </div></div>
          <div class="GridItem"><div class="Thumb--GridItem">
            <a href="${episode30}" title="مسلسل باب الحارة 13 الحلقة 30"><strong>مسلسل باب الحارة 13 الحلقة 30</strong></a>
          </div></div>
          <a href="/production/netflix/">Netflix</a>
        </div>`,
      };
    }
    if (url === `${ajaxBase}Single/Episodes.php`) {
      const form = new URLSearchParams(opts.body || "");
      assert.equal(form.get("season"), "121");
      assert.equal(form.get("post_id"), "1187246");
      return {
        body: `<a href="${episode30}"><episodetitle>الحلقة 30</episodetitle></a>
          <a href="${episode31}"><episodetitle>الحلقة 31</episodetitle></a>`,
      };
    }
    if (url === episode31 || url === episode30) {
      // Mycima answers 403 to a page request without its own Referer.
      assert.equal(opts.headers?.Referer, `${base}/`);
      return {
        body: `<li class="active hoverable"><a class="no-ajax" data-season="121" href="/season/121">الموسم 13</a></li>
          <script>var AjaxtURL = "${ajaxBase}"; var cfg = {post_id: '1187246'};</script>
          <div data-watch="https://govid.live/play/=abc"></div>`,
      };
    }
    if (url === "https://govid.live/play/=abc") {
      return {
        body: `<iframe referrerpolicy="no-referrer" src="https://mycima.help/hidden"></iframe><iframe referrerpolicy="no-referrer" src="${embedUrl}"></iframe>`,
      };
    }
    if (url === embedUrl) {
      return { body: `const videoUrl = "https://cdn.test/ep31.mp4";` };
    }
    if (url === "https://cdn.test/ep31.mp4") return { status: 206 };
    return null;
  });
  const layer = fastLayer({ http, domains: fixedDomains(base) });

  const res = await layer.resolveArabicSource({
    sourceId: "mycima",
    type: "tv",
    title: "باب الحارة",
    originalTitle: "باب الحارة",
    season: 13,
    episode: 31,
  });

  assert.equal(res.ok, true);
  assert.equal(res.url, "https://cdn.test/ep31.mp4");
  const searches = http.calls.filter((call) => call.url === `${base}/filtering/`);
  assert.ok(searches.length > 0);
  assert.ok(http.calls.some((call) => call.url === `${ajaxBase}Single/Episodes.php`));
});

test("the next episode of a series reuses the search, the series page and its season", async () => {
  const base = "https://mycima.directory";
  const series = `${base}/مسلسل-باب-الحارة-13/`;
  const episode1 = `${base}/مسلسل-باب-الحارة-13-الحلقة-1/`;
  const episode2 = `${base}/مسلسل-باب-الحارة-13-الحلقة-2/`;
  const ajaxBase = `${base}/wp-content/themes/mycima/Ajaxt/`;
  const http = stubHttp((url, opts) => {
    if (url === `${base}/filtering/`) {
      return {
        body: `<div class="BlocksHolder" id="MainFiltar">
          <div class="GridItem"><div class="Thumb--GridItem">
            <a href="${series}" title="مسلسل باب الحارة 13"><strong>مسلسل باب الحارة 13</strong></a>
          </div></div>
        </div>`,
      };
    }
    if (url === series) {
      return {
        body: `<li class="active hoverable"><a class="no-ajax" data-season="121" href="/season/121">الموسم 13</a></li>
          <script>var AjaxtURL = "${ajaxBase}"; var cfg = {post_id: '1187246'};</script>`,
      };
    }
    if (url === `${ajaxBase}Single/Episodes.php`) {
      return {
        body: `<a href="${episode1}"><episodetitle>الحلقة 1</episodetitle></a>
          <a href="${episode2}"><episodetitle>الحلقة 2</episodetitle></a>`,
      };
    }
    if (url === episode1 || url === episode2) {
      return { body: `<div data-watch="https://govid.live/play/=abc"></div>` };
    }
    if (url === "https://govid.live/play/=abc") {
      return { body: `<iframe referrerpolicy="no-referrer" src="https://mycima.help/hidden"></iframe><iframe referrerpolicy="no-referrer" src="https://govid.live/e/1/"></iframe>` };
    }
    if (url === "https://govid.live/e/1/") {
      return { body: `const videoUrl = "https://cdn.test/${url.includes("/e/1/") ? "ep" : "x"}.mp4";` };
    }
    if (url.startsWith("https://cdn.test/")) return { status: 206 };
    return null;
  });
  const layer = fastLayer({ http, domains: fixedDomains(base) });

  const args = {
    sourceId: "mycima",
    type: "tv",
    title: "باب الحارة",
    originalTitle: "باب الحارة",
    season: 13,
  };
  const first = await layer.resolveArabicSource({ ...args, episode: 1 });
  const callsAfterFirst = http.calls.length;
  const second = await layer.resolveArabicSource({ ...args, episode: 2 });

  assert.equal(first.ok, true);
  assert.equal(second.ok, true);
  // The stream of the second episode is its own, and its watch page is fetched.
  assert.ok(http.calls.some((call) => call.url === episode2));
  // Nothing before the watch page is repeated: no search, no series page, no
  // season request.
  const repeated = http.calls
    .slice(callsAfterFirst)
    .filter(
      (call) =>
        call.url === `${base}/filtering/` ||
        call.url === series ||
        call.url === `${ajaxBase}Single/Episodes.php`,
    );
  assert.deepEqual(repeated, []);
});

test("candidates cached from another episode are dropped when they lead nowhere", async () => {
  const base = "https://mycima.directory";
  const series = `${base}/مسلسل-باب-الحارة-الموسم-13/`;
  const episode1 = `${base}/مسلسل-باب-الحارة-الموسم-13-الحلقة-1/`;
  const episode2 = `${base}/مسلسل-باب-الحارة-الموسم-13-الحلقة-2/`;
  const ajaxBase = `${base}/wp-content/themes/mycima/Ajaxt/`;
  let searchReturnsSeries = false;
  const http = stubHttp((url) => {
    if (url === `${base}/filtering/`) {
      const entry = searchReturnsSeries
        ? `<a href="${series}" title="مسلسل باب الحارة الموسم 13"><strong>مسلسل باب الحارة الموسم 13</strong></a>`
        : `<a href="${episode1}" title="مسلسل باب الحارة الموسم 13 الحلقة 1"><strong>مسلسل باب الحارة الموسم 13 الحلقة 1</strong></a>`;
      return { body: `<div class="BlocksHolder" id="MainFiltar"><div class="GridItem">${entry}</div></div>` };
    }
    if (url === series) {
      return {
        body: `<li class="active hoverable"><a class="no-ajax" data-season="121" href="/season/121">الموسم 13</a></li>
          <script>var AjaxtURL = "${ajaxBase}"; var cfg = {post_id: '1187246'};</script>`,
      };
    }
    if (url === `${ajaxBase}Single/Episodes.php`) {
      return { body: `<a href="${episode2}"><episodetitle>الحلقة 2</episodetitle></a>` };
    }
    if (url === episode1 || url === episode2) {
      return { body: `<div data-watch="https://govid.live/play/=abc"></div>` };
    }
    if (url === "https://govid.live/play/=abc") {
      return {
        body: `<iframe referrerpolicy="no-referrer" src="https://mycima.help/hidden"></iframe><iframe referrerpolicy="no-referrer" src="https://govid.live/e/1/"></iframe>`,
      };
    }
    if (url === "https://govid.live/e/1/") return { body: `const videoUrl = "https://cdn.test/ep.mp4";` };
    if (url.startsWith("https://cdn.test/")) return { status: 206 };
    return null;
  });
  const layer = fastLayer({ http, domains: fixedDomains(base) });
  const args = {
    sourceId: "mycima",
    type: "tv",
    title: "باب الحارة",
    originalTitle: "باب الحارة",
    season: 13,
  };

  assert.equal((await layer.resolveArabicSource({ ...args, episode: 1 })).ok, true);

  // The site now answers with the series page: the cached episode page cannot
  // serve episode 2, so the pool must be dropped and the search repeated.
  searchReturnsSeries = true;
  const searchesBefore = http.calls.filter((call) => call.url === `${base}/filtering/`).length;
  const second = await layer.resolveArabicSource({ ...args, episode: 2 });

  assert.equal(second.ok, true);
  assert.ok(
    http.calls.filter((call) => call.url === `${base}/filtering/`).length > searchesBefore,
    "the search was not repeated",
  );
});

// ── FaselHD ─────────────────────────────────────────────────────────────────

test("FaselHD retries an empty search and refreshes stale hits, but never reuses a player link", async () => {
  const base = "https://web121012x.faselhdx.life";
  let listing = null;
  let searches = 0;
  let players = 0;
  const http = stubHttp((url) => {
    if (url.endsWith("/admin-ajax.php")) {
      searches++;
      return {
        body: listing
          ? `<a href="${base}/seasons/${listing}"><img alt="مسلسل Tulsa King"></a>`
          : "",
      };
    }
    if (url.includes("/seasons/")) {
      if (!url.endsWith(listing)) return { body: "" };
      return { body: `<a href="${base}/episodes/مسلسل-tulsa-king-الموسم-الرابع-الحلقة-3">الحلقة 3</a>` };
    }
    if (url.includes("/episodes/")) {
      return { body: `<iframe src="${base}/video_player?player_token=ABC${++players}"></iframe>` };
    }
  });
  const layer = fastLayer({ http, domains: fixedDomains(base) });
  const resolve = () => layer.resolveArabicSource({
    sourceId: "faselhd", type: "tv", title: "Tulsa King", season: 4, episode: 3,
  });
  assert.equal((await resolve()).ok, false);
  listing = "old";
  assert.equal((await resolve()).url, `${base}/video_player?player_token=ABC1`);
  const before = searches;
  assert.equal((await resolve()).url, `${base}/video_player?player_token=ABC2`);
  assert.equal(searches, before);
  listing = "new";
  assert.equal((await resolve()).url, `${base}/video_player?player_token=ABC3`);
  assert.ok(searches > before);
});

test("FaselHD warms the session, throttles a 429 and uses the direct episode links", async () => {
  const base = "https://web121012x.faselhdx.life";
  let warmed = false;
  let posts = 0;
  const http = stubHttp((url) => {
    if (url === "https://faselhd.pro/") {
      warmed = true;
      return { status: 200, url: `${base}/` };
    }
    if (url === `${base}/`) return { status: 200 };
    if (url === `${base}/wp-admin/admin-ajax.php`) {
      // a cold session gets a Cloudflare challenge
      if (!warmed) return { status: 403 };
      posts += 1;
      if (posts === 1) return { status: 429 };
      return {
        body: `<a href="${base}/seasons/مسلسل-tulsa-king"><img alt="مسلسل Tulsa King"></a>`,
      };
    }
    if (url.includes("/seasons/")) {
      return {
        body: `<a href="${base}/episodes/مسلسل-tulsa-king-الموسم-الرابع-الحلقة-1">الحلقة 1</a>
               <a href="${base}/episodes/مسلسل-tulsa-king-الموسم-الرابع-الحلقة-2">الحلقة 2</a>
               <script>window.location.href = '${base}/series/مسلسل-tulsa-king-الموسم-الأول'</script>`,
      };
    }
    if (url.includes("/episodes/")) {
      return { body: `<iframe src="${base}/video_player?player_token=ABC123"></iframe>` };
    }
    return null;
  });
  const domains = createDomainResolver({
    request: http.request,
    seeds: { faselhd: ["https://faselhd.pro"] },
  });
  const layer = fastLayer({ http, domains });

  const res = await layer.resolveArabicSource({
    sourceId: "faselhd",
    type: "tv",
    title: "Tulsa King",
    originalTitle: "Tulsa King",
    season: 4,
    episode: 1,
  });

  assert.equal(res.ok, true);
  assert.equal(res.kind, "webview");
  assert.equal(res.url, `${base}/video_player?player_token=ABC123`);
  // the homepage warm-up came from the seed probe, before any POST
  assert.equal(warmed, true);
  assert.ok(posts >= 2, "the 429 was retried");
  // /seasons/<slug> renders the episodes itself: no /series/ hop
  assert.equal(http.calls.some((call) => call.url.includes("/series/")), false);
});

// ── FaselHD: a season link whose slug carries no ordinal ────────────────────

test("FaselHD numbers a season link without an ordinal from the page it points at", async () => {
  const base = "https://web12226x.faselhdx.life";
  const hub = `${base}/seasons/مسلسل-dexter-resurrection`;
  const season1 = `${base}/series/dexter-resurrection`;
  const season2 = `${base}/series/مسلسل-dexter-resurrection-الموسم-الثاني`;
  const episode = (season, n) =>
    `${base}/episodes/مسلسل-dexter-resurrection-الموسم-${season}-الحلقة-${n}`;
  const http = stubHttp((rawUrl) => {
    // the resolver hands out percent-encoded URLs; the fixtures are not
    const url = decodeURIComponent(rawUrl);
    if (url.endsWith("/admin-ajax.php")) {
      return { body: `<a href="${hub}"><img alt="مسلسل Dexter Resurrection"></a>` };
    }
    if (url === hub) {
      // The hub links to both seasons; the first one has no ordinal in its
      // slug and its title block belongs to the previous season.
      return {
        body: `<script>window.location.href = '${season1}'</script>
               <script>window.location.href = '${season2}'</script>
               <a href="${episode("الثاني", 1)}">الحلقة 1</a>`,
      };
    }
    if (url === season1) {
      return { body: `<a href="${episode("الأول", 1)}">الحلقة 1</a>` };
    }
    if (url === season2) {
      return { body: `<a href="${episode("الثاني", 1)}">الحلقة 1</a>` };
    }
    if (url.startsWith(`${base}/episodes/`)) {
      return { body: `<iframe src="${base}/video_player?player_token=ABC"></iframe>` };
    }
    return null;
  });
  const layer = fastLayer({ http, domains: fixedDomains(base) });

  const res = await layer.resolveArabicSource({
    sourceId: "faselhd",
    type: "tv",
    title: "Dexter: Resurrection",
    originalTitle: "Dexter: Resurrection",
    season: 1,
    episode: 1,
  });

  assert.equal(res.ok, true);
  // season 1 lives on the unnumbered link, never on the hub's own season-2 list
  assert.equal(decodeURIComponent(res.matched.url), episode("الأول", 1));
  assert.equal(
    http.calls.some((call) => decodeURIComponent(call.url) === season2),
    false,
  );
});

test("FaselHD never plays another season's page when the link is unnumbered", async () => {
  const base = "https://web12226x.faselhdx.life";
  const hub = `${base}/seasons/مسلسل-x`;
  const season2 = `${base}/series/مسلسل-x-الموسم-الثاني`;
  const http = stubHttp((rawUrl) => {
    const url = decodeURIComponent(rawUrl);
    if (url.endsWith("/admin-ajax.php")) {
      return { body: `<a href="${hub}"><img alt="مسلسل X"></a>` };
    }
    if (url === hub) {
      return { body: `<script>window.location.href = '${season2}'</script>` };
    }
    if (url === season2) {
      return {
        body: `<a href="${base}/episodes/مسلسل-x-الموسم-الثاني-الحلقة-1">الحلقة 1</a>`,
      };
    }
    if (url.startsWith(`${base}/episodes/`)) {
      return { body: `<iframe src="${base}/video_player?player_token=ABC"></iframe>` };
    }
    return null;
  });
  const layer = fastLayer({ http, domains: fixedDomains(base) });

  const res = await layer.resolveArabicSource({
    sourceId: "faselhd",
    type: "tv",
    title: "X",
    originalTitle: "X",
    season: 1,
    episode: 1,
  });

  assert.equal(res.ok, false);
});

// ── Stream verification ─────────────────────────────────────────────────────

test("a media playlist verifies: its first entry is a segment, not a playlist", async () => {
  const http = stubHttp((url) => {
    if (url === "https://cdn.test/master.m3u8") {
      return {
        body: `#EXTM3U\n#EXT-X-TARGETDURATION:10\n#EXTINF:10.0,\nhttps://cdn.test/seg-1.ts`,
      };
    }
    if (url === "https://cdn.test/seg-1.ts") return { status: 200, body: "\u0000\u0001binary" };
    return null;
  });
  const layer = fastLayer({ http });
  const ctx = layer.createContext({}, "site");

  assert.equal(
    await layer.verifyStream({ kind: "m3u8", url: "https://cdn.test/master.m3u8", headers: {} }, ctx),
    true,
  );
  // the segment is never parsed as if it were a playlist
  assert.equal(http.calls.length, 2);
});

test("a master playlist still verifies its first variant's segment", async () => {
  const http = stubHttp((url) => {
    if (url === "https://cdn.test/master.m3u8") {
      return { body: `#EXTM3U\n#EXT-X-STREAM-INF:BANDWIDTH=1\nhttps://cdn.test/v1.m3u8` };
    }
    if (url === "https://cdn.test/v1.m3u8") {
      return { body: `#EXTM3U\n#EXTINF:10.0,\nhttps://cdn.test/seg-1.ts` };
    }
    if (url === "https://cdn.test/seg-1.ts") return { status: 206 };
    return null;
  });
  const layer = fastLayer({ http });
  const ctx = layer.createContext({}, "site");

  assert.equal(
    await layer.verifyStream({ kind: "m3u8", url: "https://cdn.test/master.m3u8", headers: {} }, ctx),
    true,
  );

  const dead = stubHttp((url) => {
    if (url === "https://cdn.test/master.m3u8") {
      return { body: `#EXTM3U\n#EXT-X-STREAM-INF:BANDWIDTH=1\nhttps://cdn.test/v1.m3u8` };
    }
    if (url === "https://cdn.test/v1.m3u8") {
      return { body: `#EXTM3U\n#EXTINF:10.0,\nhttps://cdn.test/seg-1.ts` };
    }
    return { status: 403 };
  });
  const deadLayer = fastLayer({ http: dead });
  assert.equal(
    await deadLayer.verifyStream(
      { kind: "m3u8", url: "https://cdn.test/master.m3u8", headers: {} },
      deadLayer.createContext({}, "site"),
    ),
    false,
  );
});

// ── Internal servers ────────────────────────────────────────────────────────

const watchPage = (base) => `
  <div class="WatchServers"><titleshape>سيرفرات المشاهدة</titleshape>
    <ul id="watch">
      <li data-watch="${base}/?edn_player=1">Vidsharing</li>
      <li data-watch="${base}/?edn_player=2">StreamHG</li>
    </ul>
  </div>`;

test("a resolved stream carries the watch page's servers and the one playing", async () => {
  const base = "https://mycima.test";
  const http = stubHttp((url) => {
    if (url === `${base}/filtering/`) {
      return {
        body: `<div id="MainFiltar"><a href="${base}/watch/ep1"><strong>مسلسل Dexter Resurrection الموسم الاول الحلقة 1 مترجمة</strong></a></div>`,
      };
    }
    if (url === `${base}/watch/ep1`) return { body: watchPage(base) };
    if (url === `${base}/?edn_player=1`) {
      return { body: `<script>const videoUrl = "https://cdn.test/one.m3u8"</script>` };
    }
    if (url === `${base}/?edn_player=2`) {
      return { body: `<script>const videoUrl = "https://cdn.test/two.m3u8"</script>` };
    }
    if (url === "https://cdn.test/one.m3u8") {
      return { body: `#EXTM3U\n#EXTINF:10.0,\nhttps://cdn.test/one.ts` };
    }
    if (url === "https://cdn.test/one.ts") return { status: 200, body: "binary" };
    return null;
  });
  const layer = fastLayer({ http, domains: fixedDomains(base) });

  const res = await layer.resolveArabicSource({
    sourceId: "mycima",
    type: "tv",
    title: "Dexter: Resurrection",
    originalTitle: "Dexter: Resurrection",
    season: 1,
    episode: 1,
  });

  assert.equal(res.ok, true);
  assert.equal(res.url, "https://cdn.test/one.m3u8");
  assert.equal(res.pageUrl, `${base}/watch/ep1`);
  assert.equal(res.serverId, res.servers[0].id);
  assert.equal(res.serverLabel, "Vidsharing");
  assert.deepEqual(
    res.servers.map((server) => server.label),
    ["Vidsharing", "StreamHG"],
  );
});

test("one named server of a watch page resolves on its own", async () => {
  const base = "https://mycima.test";
  const http = stubHttp((url) => {
    if (url === `${base}/watch/ep1`) return { body: watchPage(base) };
    if (url === `${base}/?edn_player=1`) {
      return { body: `<script>const videoUrl = "https://cdn.test/one.m3u8"</script>` };
    }
    if (url === `${base}/?edn_player=2`) {
      return { body: `<script>const videoUrl = "https://cdn.test/two.m3u8"</script>` };
    }
    for (const name of ["one", "two"]) {
      if (url === `https://cdn.test/${name}.m3u8`) {
        return { body: `#EXTM3U\n#EXTINF:10.0,\nhttps://cdn.test/${name}.ts` };
      }
      if (url === `https://cdn.test/${name}.ts`) return { status: 200, body: "binary" };
    }
    return null;
  });
  const layer = fastLayer({ http });

  const listed = await layer.listArabicServers({ sourceId: "mycima", url: `${base}/watch/ep1` });
  assert.equal(listed.ok, true);
  assert.deepEqual(listed.servers.map(s => s.label), ["Vidsharing", "StreamHG"]);

  const res = await layer.resolveArabicServer({
    sourceId: "mycima",
    url: `${base}/watch/ep1`,
    serverId: listed.servers[1].id,
  });
  assert.equal(res.ok, true);
  assert.equal(res.url, "https://cdn.test/two.m3u8");
  assert.equal(res.serverLabel, "StreamHG");
  // A manual choice must never quietly play another server.
  const gone = await layer.resolveArabicServer({
    sourceId: "mycima",
    url: `${base}/watch/ep1`,
    serverId: "9",
  });
  assert.equal(gone.ok, false);
  assert.ok(!http.calls.some(({ url }) => url.includes("edn_player=1")));
});

test("manual picks follow names through rotated tokens and reordered lists", async () => {
  const url = "https://mycima.test/watch/ep1";
  let rotated = false;
  const http = stubHttp((target) => {
    if (target === url) {
      const names = rotated ? ["B", "A"] : ["A", "B"];
      return { body: names.map(name => `<li data-watch="https://mycima.test/?edn_player=${name}${Number(rotated)}">${name}</li>`).join("") };
    }
    if (target.endsWith("=B1")) return { body: `const videoUrl = "https://cdn.test/b.mp4"` };
    if (target.endsWith("b.mp4")) return { status: 206 };
  });
  const layer = fastLayer({ http });
  const page = { sourceId: "mycima", url };
  const old = (await layer.listArabicServers(page)).servers[1];
  rotated = true;
  const picked = await layer.resolveArabicServer({ ...page, serverId: old.id, serverUrl: old.url });
  assert.equal(picked.serverLabel, "B");
});

test("FaselHD rejects an unmarked episode under a conflicting heading", async () => {
  const base = "https://fasel.test";
  const http = stubHttp(url => {
    if (url.includes("admin-ajax")) return { body: `<a href="/seasons/show">Dexter Resurrection</a>` };
    if (url.includes("/seasons/")) return { body: `<div onclick="window.location.href='/series/show'"></div>` };
    if (url.includes("/series/")) return { body: `<h1>الموسم الثاني</h1><a href="/episodes/show">الحلقة 1</a>` };
    return { body: `video_player?player_token=BAD` };
  });
  const layer = fastLayer({ http, domains: fixedDomains(base) });
  const res = await layer.resolveArabicSource({sourceId:"faselhd", type:"tv", title:"Dexter Resurrection", season:1, episode:1});
  assert.ok(http.calls.some(call => call.url.includes("/series/")));
  assert.equal(res.ok, false);
});

test("a broken variant returning an HTML page cannot pass HLS validation", async () => {
  const http = stubHttp(url => ({ body: url.endsWith("/master") ? "#EXTM3U\n#EXT-X-STREAM-INF:BANDWIDTH=1\nvariant" : "<html>error</html>" }));
  const layer = fastLayer({ http });
  assert.equal(await layer.verifyStream({kind:"m3u8", url:"https://cdn.test/master"}, layer.createContext()), false);
});

test("an unmarked Fasel episode from a two-season page is not guessed as season one", async () => {
  const base = "https://fasel.test";
  const first = `${base}/series/show`;
  const second = `${base}/series/show-season-2`;
  const episode = `${base}/episodes/show-episode-1`;
  const http = stubHttp(url => {
    if (url.endsWith("admin-ajax.php")) return { body: `<a href="${base}/seasons/show">Dexter Resurrection</a>` };
    if (url.includes("/seasons/")) return { body: `<script>window.location.href='${first}'</script><script>window.location.href='${second}'</script>` };
    if (url === first || url === second) return { body: `<h1>show</h1><a href="${episode}">Episode 1</a>` };
    if (url.includes("/episodes/")) return { body: `<iframe src="${base}/video_player?player_token=bad"></iframe>` };
    return null;
  });
  const layer = fastLayer({ http, domains: fixedDomains(base) });
  const result = await layer.resolveArabicSource({ sourceId: "faselhd", type: "tv", title: "Dexter Resurrection", season: 1, episode: 1 });
  assert.equal(result.ok, false);
  assert.ok(!http.calls.some(call => call.url.includes("/episodes/")));
});

test("server page authorization rejects an arbitrary URL before any network request", async () => {
  const authority = {};
  const http = stubHttp(() => { throw new Error("should not make request"); });
  const layer = createLayer({ http, requirePageIssuer: authority });
  const page = { sourceId: "mycima", url: "https://mycima.test/watch/one" };
  assert.deepEqual(await layer.listArabicServers(page), { ok: false, error: "Unknown watch page" });
  assert.deepEqual(await layer.resolveArabicServer({ ...page, serverId: "vidsharing" }), {
    ok: false,
    error: "Unknown watch page",
  });
  assert.equal(http.calls.length, 0);
});

test("a server token that rotated is rejected, never replaced by the page's first server", async () => {
  const base = "https://mycima.test";
  const pageUrl = `${base}/watch/one`;
  const http = stubHttp(url => url === pageUrl ? { body: `<li data-watch="${base}/?edn_player=A">A</li><li data-watch="${base}/?edn_player=B">B</li>` } : null);
  const layer = fastLayer({ http });
  const result = await layer.resolveArabicServer({ sourceId: "mycima", url: pageUrl, serverId: "missing-server" });
  assert.equal(result.ok, false);
  assert.equal(http.calls.length, 1);
});

test("oversized playlist segment failures retain HTTP status when deciding validity", async () => {
  const verify = status => {
    const http = stubHttp(url => {
      if (url.endsWith("/master")) return { body: "#EXTM3U\n#EXTINF:10,\nhttps://cdn.test/segment" };
      throw Object.assign(new Error("response too large"), { status });
    });
    const layer = fastLayer({ http });
    return layer.verifyStream({ kind: "m3u8", url: "https://cdn.test/master" }, layer.createContext());
  };
  assert.equal(await verify(200), true);
  assert.equal(await verify(403), false);
});

// ── Shahid4u ────────────────────────────────────────────────────────────────

test("Shahid4u searches /search?s=, resolves the server token and reads the packed embed", async () => {
  const base = "https://shiid4u.here";
  const episode = (n) => `${base}/episode/مسلسل-tulsa-king-الحلقة-${n}-مترجمة`;
  const watch = (n) => `${base}/watch/tulsa-king-${n}`;
  const packed = String.raw`eval(function(p,a,c,k,e,d){while(c--)if(k[c])p=p.replace(new RegExp('\\b'+e(c)+'\\b','g'),k[c]);return p}('0:"1"',10,2,'hls2|https://cdn.test/master.m3u8'.split('|'),0,{}))`;
  const http = stubHttp((url, opts = {}) => {
    if (url.startsWith(`${base}/search?s=`)) {
      return {
        body: `<a href="${episode(6)}" class="show-card"><span class="ep">الحلقة<br/>6</span><span class="categ">مسلسلات</span><p class="title">مسلسل Tulsa King الموسم الاول الحلقة 6 مترجمة</p></a>`,
      };
    }
    if (url === episode(6)) {
      return {
        body: `<a href="${episode(6)}" class="epss active">الحلقة 6</a>
          <a href="${episode(1)}" class="epss ">الحلقة 1</a>
          <a href="${watch(6)}" class="btn watch">مشاهدة</a>`,
      };
    }
    if (url === episode(1)) {
      return { body: `<a href="${watch(1)}" class="btn watch">مشاهدة</a>` };
    }
    if (url === watch(1)) {
      return {
        body: `<script>const servers=[{"id":1,"name":"earnvids","resolve_token":"REAL"}];
          const watchResolveKey="k1";
          const resolveUrl="${base}\\/watch\\/resolve";
          const csrfToken="csrf1";</script>
          <button data-honeytoken="watch" data-token="HONEY"></button>`,
      };
    }
    if (url === `${base}/watch/resolve` && opts.method === "POST") {
      const body = JSON.parse(opts.body);
      assert.equal(body.token, "REAL");
      assert.equal(body.key, "k1");
      assert.equal(opts.headers?.["X-CSRF-TOKEN"], "csrf1");
      return { body: JSON.stringify({ ok: true, url: "/m/abc123" }) };
    }
    if (url === `${base}/m/abc123`) {
      return { body: `<iframe src="https://fastvid.cam/embed/xyz"></iframe>` };
    }
    if (url === "https://fastvid.cam/embed/xyz") {
      return { body: `<script>${packed}</script>` };
    }
    if (url === "https://cdn.test/master.m3u8") {
      return { body: "#EXTM3U\n#EXTINF:6,\nhttps://cdn.test/s1.ts\n" };
    }
    if (url === "https://cdn.test/s1.ts") return { status: 206 };
    return null;
  });
  const layer = fastLayer({ http, domains: fixedDomains(base) });

  const res = await layer.resolveArabicSource({
    sourceId: "shahid4u",
    type: "tv",
    title: "Tulsa King",
    originalTitle: "Tulsa King",
    season: 1,
    episode: 1,
  });

  assert.equal(res.ok, true);
  assert.equal(res.kind, "m3u8");
  assert.equal(res.url, "https://cdn.test/master.m3u8");
  assert.equal(res.headers?.Referer, watch(1));
  assert.ok(http.calls.some((call) => decodeURIComponent(call.url) === episode(1)));
  const posts = http.calls.filter((call) => call.method === "POST");
  assert.equal(posts.length, 1);
  assert.equal(posts[0].url, `${base}/watch/resolve`);
});

// ── Lodynet ─────────────────────────────────────────────────────────────────

test("Lodynet searches /?s= and never falls back to the autocomplete", async () => {
  const base = "https://lodynet.watch";
  const http = stubHttp((url) => {
    if (url.startsWith(`${base}/?s=`)) {
      return {
        url: `${base}/search/Oppenheimer`,
        body: `<a class="SuggestionsItems" href="${base}/latest/">أحدث الحلقات</a>
               <div id="PrimarySearchResult"></div>`,
      };
    }
    return null;
  });
  const layer = fastLayer({ http, domains: fixedDomains(base) });

  const res = await layer.resolveArabicSource({
    sourceId: "lodynet",
    type: "movie",
    title: "Oppenheimer",
    originalTitle: "Oppenheimer",
    year: 2023,
  });

  assert.equal(res.ok, false);
  assert.equal(
    http.calls.some((call) => call.url.includes("RequestSearch.php")),
    false,
  );
});

// ── Unknown sources ─────────────────────────────────────────────────────────

test("an unknown source and a missing title are reported, not guessed", async () => {
  const layer = fastLayer({ http: stubHttp(() => null) });
  assert.deepEqual(await layer.resolveArabicSource({ sourceId: "nope" }), {
    ok: false,
    error: "Unknown source: nope",
  });
  assert.deepEqual(await layer.resolveArabicSource({ sourceId: "akwam" }), {
    ok: false,
    error: "Missing title",
  });
});

// ── Season blocks ───────────────────────────────────────────────────────────

test("a season block that names another season is never played", () => {
  const layer = fastLayer({ http: stubHttp(() => null) });

  // the site labels its only season "s12" and the request is season 1
  assert.equal(layer.pickSeason([{ number: 12, episodes: [] }], 1), null);
  // an unmarked single season is still usable
  assert.deepEqual(layer.pickSeason([{ number: null, episodes: [] }], 3), {
    number: null,
    episodes: [],
  });
  assert.deepEqual(
    layer.pickSeason([{ number: 1 }, { number: 2 }], 2),
    { number: 2 },
  );
  assert.equal(layer.pickSeason([{ number: 1 }, { number: 2 }], 3), null);
  assert.equal(layer.pickSeason([], 1), null);
});

test("a decorative anchor whose only label is its own link is not a title", () => {
  const layer = fastLayer({ http: stubHttp(() => null) });
  const ctx = layer.createContext({}, "site");
  const selection = layer.select(
    [
      { url: "https://site.test/play", title: "https://bt.alooy tv.xyz/watch/x.html" },
      { url: "https://site.test/1", title: "مسلسل باب الحارة" },
    ],
    ["باب الحارة"],
    { type: "tv", groupByBase: true },
    ctx,
  );
  assert.equal(selection.picked.url, "https://site.test/1");
});

// ── The provider's own name for a title ─────────────────────────────────────

function arabicNamedAkwamHttp({ latin = false, deadLatin = false } = {}) {
  const base = "https://akwam.ss";
  return stubHttp((url) => {
    if (url === `${base}/sitemap.xml`) {
      return {
        body: `<sitemapindex><sitemap><loc>${base}/sitemap/series-0.xml</loc></sitemap></sitemapindex>`,
      };
    }
    if (url === `${base}/sitemap/series-0.xml`) {
      return {
        body: `<urlset>
          <url><loc>${base}/series/77/alrafaq-الموسم-الاول</loc>
            <image:image><image:title>الرفاق الموسم الاول</image:title></image:image></url>
          ${
            latin
              ? `<url><loc>${base}/series/78/the-boys-الموسم-الاول</loc>
            <image:image><image:title>The Boys الموسم الاول</image:title></image:image></url>`
              : ""
          }
        </urlset>`,
      };
    }
    if (url.includes("/series/77/")) {
      return { body: `<a href="${base}/episode/701/alrafaq-الحلقة-1">الحلقة 1</a>` };
    }
    if (url.includes("/series/78/")) {
      return { body: `<a href="${base}/episode/801/the-boys-الحلقة-1">الحلقة 1</a>` };
    }
    if (url.includes("/episode/701/")) {
      return { body: `<a href="${base}/watch/9100/701/alrafaq-s01e01">مشاهدة</a>` };
    }
    if (url.includes("/episode/801/")) {
      return { body: `<a href="${base}/watch/9200/801/the-boys-s01e01">مشاهدة</a>` };
    }
    if (url.includes("/watch/9100/")) {
      return {
        body: `<script type="application/ld+json">{"@type":"VideoObject","contentUrl":"https://s301d1.downet.net/download/tok/hash/The.Boys.S01E01.arabic.mp4"}</script>`,
      };
    }
    if (url.includes("/watch/9200/")) {
      return {
        body: `<script type="application/ld+json">{"@type":"VideoObject","contentUrl":"https://s301d1.downet.net/download/tok/hash/The.Boys.S01E01.latin.mp4"}</script>`,
      };
    }
    if (url.startsWith("https://s301d1.downet.net/")) {
      return { status: deadLatin ? 404 : 206 };
    }
    return null;
  });
}

test("a title the provider only knows under its own name is resolved on the second pass", async () => {
  const http = arabicNamedAkwamHttp();
  const layer = fastLayer({
    http,
    domains: fixedDomains("https://akwam.ss"),
    cache: createCache(),
  });
  const args = {
    sourceId: "akwam",
    type: "tv",
    title: "The Boys",
    originalTitle: "The Boys",
    year: 2019,
    season: 1,
    episode: 1,
  };

  const without = await layer.resolveArabicSource(args);
  assert.equal(without.ok, false, "the English name matches nothing in an Arabic index");

  const withAlt = await layer.resolveArabicSource({ ...args, altTitles: ["الرفاق"] });
  assert.equal(withAlt.ok, true);
  assert.match(withAlt.url, /The\.Boys\.S01E01\.arabic\.mp4$/);
  assert.equal(withAlt.matched.title, "الرفاق الموسم الاول");
});

test("a dead stream is not retried under the provider's own name", async () => {
  const http = arabicNamedAkwamHttp({ latin: true, deadLatin: true });
  const layer = fastLayer({
    http,
    domains: fixedDomains("https://akwam.ss"),
    cache: createCache(),
  });
  const res = await layer.resolveArabicSource({
    sourceId: "akwam",
    type: "tv",
    title: "The Boys",
    originalTitle: "The Boys",
    altTitles: ["الرفاق"],
    season: 1,
    episode: 1,
  });

  assert.equal(res.ok, false);
  // The title was there and its stream failed: a second pass would only repeat it.
  assert.equal(http.calls.filter((call) => call.url.includes("/series/78/")).length, 1);
  assert.equal(http.calls.filter((call) => call.url.includes("/series/77/")).length, 0);
});
