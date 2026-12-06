import assert from "node:assert/strict";
import test from "node:test";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const mdblist = require("../src/ipc/mdblist.js");
const { _internal } = mdblist;

const tmpFile = () =>
  path.join(fs.mkdtempSync(path.join(os.tmpdir(), "mdblist-test-")), "cache.json");

test("validates every op before a request is built", () => {
  assert.equal(_internal.buildRequest("nope", {}).error, "Unknown op: nope");
  assert.equal(_internal.buildRequest("listItems", {}).error, "Invalid list reference");
  assert.equal(_internal.buildRequest("listItems", { listId: "12x" }).error, "Invalid list reference");
  assert.equal(
    _internal.buildRequest("listItems", { username: "a b", listname: "x" }).error,
    "Invalid list reference",
  );
  assert.equal(_internal.buildRequest("mediaInfo", { type: "movie", id: "abc" }).error, "Invalid media id");
  assert.equal(_internal.buildRequest("mediaInfo", { type: "movie", id: "tt0133093", provider: "imdb" }).error, undefined);
  assert.equal(_internal.buildRequest("search", { type: "movie" }).error, "Missing query");
  assert.equal(_internal.buildRequest("publicList", { username: "u", listname: "s" }).needsKey, false);
  assert.equal(_internal.buildRequest("user", {}).needsKey, true);
});

test("the batch media endpoint resolves up to 200 ids in one request", () => {
  const request = _internal.buildRequest("mediaBatch", {
    type: "movie",
    ids: Array.from({ length: 250 }, (_, index) => index + 1),
  });
  assert.equal(request.method, "POST");
  assert.equal(request.path, "/tmdb/movie/");
  assert.equal(request.body.ids.length, _internal.MAX_MEDIA_BATCH_IDS);
  assert.equal(_internal.buildRequest("mediaBatch", { type: "movie", ids: [] }).error, "No ids");
  assert.equal(
    _internal.buildRequest("mediaBatch", { type: "nope", ids: [1] }).error,
    "Invalid media type",
  );
  // IMDb ids are validated as such when that provider is used
  const imdb = _internal.buildRequest("mediaBatch", {
    type: "show",
    provider: "imdb",
    ids: ["tt0133093", "nope"],
  });
  assert.deepEqual(imdb.body.ids, ["tt0133093"]);
});

test("list items accept a cursor, the full append set and a release bound", () => {
  const request = _internal.buildRequest("listItems", {
    listId: 42,
    limit: 1000,
    cursor: "opaque-cursor",
    append: "genres,poster,description,ratings_all",
    releasedTo: "2026-01-01",
  });
  assert.equal(request.params.cursor, "opaque-cursor");
  assert.equal(request.params.append_to_response, "genres,poster,description,ratings_all");
  assert.equal(request.params.released_to, "2026-01-01");
  // a malformed bound is dropped rather than sent
  assert.equal(
    _internal.buildRequest("listItems", { listId: 42, releasedTo: "tomorrow" }).params
      .released_to,
    undefined,
  );
});

test("clamps pagination, batch size and enum values", () => {
  const items = _internal.buildRequest("listItems", {
    listId: 42,
    limit: 99999,
    offset: -5,
    sort: "bogus",
    order: "sideways",
    unified: true,
  });
  assert.equal(items.params.limit, 1000);
  assert.equal(items.params.offset, 0);
  assert.equal(items.params.sort, undefined);
  assert.equal(items.params.order, undefined);
  assert.equal(items.params.unified, true);

  const batch = _internal.buildRequest("ratingsBatch", {
    type: "movie",
    source: "imdb",
    ids: Array.from({ length: 250 }, (_, i) => i + 1),
  });
  assert.equal(batch.body.ids.length, _internal.MAX_BATCH_IDS);
  assert.equal(batch.body.provider, "tmdb");
  assert.equal(_internal.buildRequest("ratingsBatch", { type: "movie", source: "nope", ids: [1] }).error, "Invalid rating request");

  const catalog = _internal.buildRequest("catalog", {
    type: "show",
    limit: 5000,
    scoreMin: 250,
    sort: "imdbrating",
    sortOrder: "asc",
  });
  assert.equal(catalog.path, "/catalog/show");
  assert.equal(catalog.params.limit, 100);
  assert.equal(catalog.params.score_min, undefined);
  assert.equal(catalog.params.sort, "imdbrating");
  assert.equal(catalog.params.sort_order, "asc");
});

test("never puts the API key in a cached entry, and keeps accounts apart", () => {
  const request = _internal.buildRequest("listItems", { listId: 7, limit: 20 });
  request.apiKey = "secret-key";
  assert.match(_internal.buildUrl(request), /apikey=secret-key/);
  assert.ok(!_internal.cacheKeyFor(request).includes("secret-key"));
  // A cached list, rating or catalog row belongs to the key that fetched it.
  assert.notEqual(
    _internal.cacheKeyFor(request),
    _internal.cacheKeyFor({ ...request, apiKey: "another-key" }),
  );
  assert.equal(
    _internal.cacheKeyFor(request),
    _internal.cacheKeyFor({ ...request, apiKey: "secret-key" }),
  );
  assert.match(_internal.cacheKeyFor({ ...request, apiKey: "" }), /^nokey /);
});

test("shapes the keyless public list JSON like the API response", () => {
  const shaped = _internal.shapePublicList([
    { id: 1, title: "A", mediatype: "movie", imdb_id: "tt0000001", release_year: 2001, rank: 500 },
    { id: 2, title: "B", mediatype: "show", imdb_id: "nope", tvdbid: 99 },
    { id: 0, title: "broken" },
    { title: "no id" },
  ]);
  assert.equal(shaped.movies.length, 1);
  assert.equal(shaped.shows.length, 1);
  assert.equal(shaped.movies[0].ids.tmdb, 1);
  assert.equal(shaped.movies[0].rank, 1);
  assert.equal(shaped.shows[0].imdb_id, null);
  assert.equal(shaped.shows[0].tvdb_id, 99);
  assert.equal(shaped.source, "public-json");
});

test("unifies movies and shows by rank", () => {
  const { items, hasMore } = _internal.unifyItems({
    movies: [{ id: 1, rank: 2 }, { id: 2, rank: 4 }],
    shows: [{ id: 3, rank: 1 }, { id: 4, rank: 3 }],
    hasMore: true,
  });
  assert.deepEqual(items.map((item) => item.id), [3, 1, 4, 2]);
  assert.equal(items[0].mediatype, "show");
  assert.equal(items[1].mediatype, "movie");
  assert.equal(hasMore, true);
});

test("keeps only ratings that carry a value", () => {
  const ratings = _internal.ratingsBySource([
    { source: "imdb", value: 8.1, score: 81, votes: 1000 },
    { source: "metacriticuser", value: null, score: null, votes: null },
    { source: "", value: 5 },
  ]);
  assert.deepEqual(Object.keys(ratings), ["imdb"]);
  assert.equal(ratings.imdb.votes, 1000);
});

test("caches responses, respects the quota and falls back to stale data", async () => {
  _internal.setCacheFile(tmpFile());
  const originalFetch = globalThis.fetch;
  let calls = 0;
  globalThis.fetch = async () => {
    calls += 1;
    return {
      ok: true,
      status: 200,
      headers: new Map([
        ["x-ratelimit-limit", "1000"],
        ["x-ratelimit-remaining", "0"],
        ["x-ratelimit-reset", String(Math.floor(Date.now() / 1000) + 3600)],
      ]),
      text: async () => JSON.stringify({ movies: [{ id: 1 }], shows: [] }),
    };
  };

  try {
    const first = await mdblist.call("listItems", { listId: 5 }, "key");
    assert.equal(first.ok, true);
    assert.equal(first.cached, false);
    assert.equal(calls, 1);

    // second call is served from cache, no request spent
    const second = await mdblist.call("listItems", { listId: 5 }, "key");
    assert.equal(second.cached, true);
    assert.equal(calls, 1);

    // quota is exhausted now: an uncached query must not burn a request
    const third = await mdblist.call("listItems", { listId: 6 }, "key");
    assert.equal(third.ok, false);
    assert.equal(third.status, 429);
    assert.equal(calls, 1);

    // ...but a stale copy of a known query is still served
    const stale = await mdblist.call(
      "listItems",
      { listId: 5 },
      "key",
    );
    assert.equal(stale.ok, true);

    const quota = mdblist.quotaSnapshot();
    assert.equal(quota.known, true);
    assert.equal(quota.remaining, 0);
    assert.equal(quota.exhausted, true);
  } finally {
    globalThis.fetch = originalFetch;
    mdblist.flushCache();
  }
});

test("refuses keyless calls that need a key and reports API errors", async () => {
  _internal.setCacheFile(tmpFile());
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async () => ({
    ok: false,
    status: 403,
    headers: new Map(),
    text: async () => JSON.stringify({ error: "Catalog query limit reached.", limit: 5 }),
  });

  try {
    const noKey = await mdblist.call("user", {}, "");
    assert.equal(noKey.ok, false);
    assert.equal(noKey.status, 401);

    const limited = await mdblist.call("catalog", { type: "movie" }, "key");
    assert.equal(limited.ok, false);
    assert.equal(limited.status, 403);
    assert.equal(limited.catalogLimit, 5);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("a response without rate-limit headers never looks like an empty quota", async () => {
  _internal.setCacheFile(tmpFile());
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async () => ({
    ok: true,
    status: 200,
    headers: new Map(),
    text: async () => JSON.stringify({ movies: [], shows: [] }),
  });
  try {
    const first = await mdblist.call("listItems", { listId: 91 }, "key");
    assert.equal(first.ok, true);
    const quota = mdblist.quotaSnapshot();
    assert.equal(quota.exhausted, false);
    // a second, uncached call must still be attempted
    const second = await mdblist.call("listItems", { listId: 92 }, "key");
    assert.equal(second.ok, true);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("the /user body is used when the headers carry no counter", async () => {
  _internal.setCacheFile(tmpFile());
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async () => ({
    ok: true,
    status: 200,
    headers: new Map(),
    text: async () =>
      JSON.stringify({
        username: "someone",
        rate_limit: 1000,
        rate_limit_remaining: 42,
        rate_limit_reset: Math.floor(Date.now() / 1000) + 3600,
      }),
  });
  try {
    const result = await mdblist.call("user", {}, "key");
    assert.equal(result.ok, true);
    const quota = mdblist.quotaSnapshot();
    assert.equal(quota.limit, 1000);
    assert.equal(quota.remaining, 42);
    assert.equal(quota.exhausted, false);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("retries are not attempted for a catalog that is still being built", async () => {
  _internal.setCacheFile(tmpFile());
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async () => ({
    ok: false,
    status: 202,
    headers: new Map(),
    text: async () => JSON.stringify({ error: "Catalog is being built.", retry_after: 7 }),
  });
  try {
    const result = await mdblist.call("catalog", { type: "movie", sort: "score" }, "key");
    assert.equal(result.ok, false);
    assert.equal(result.status, 202);
    assert.equal(result.retryAfter, 7);
  } finally {
    globalThis.fetch = originalFetch;
  }
});
