import assert from "node:assert/strict";
import test from "node:test";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const imdb = require("../src/ipc/imdb.js");
const { _internal } = imdb;

const tmpFile = () =>
  path.join(fs.mkdtempSync(path.join(os.tmpdir(), "imdb-test-")), "cache.json");

const jsonResponse = (body, { ok = true, status = 200 } = {}) => ({
  ok,
  status,
  text: async () => JSON.stringify(body),
});

// The `data` object of a GraphQL response, which is what the shaper receives.
const titleData = (edges) => ({
  title: { id: "tt0111161", moreLikeThisTitles: { edges } },
});

const node = (overrides = {}) => ({
  id: "tt0114369",
  titleText: { text: "Se7en" },
  titleType: { id: "movie", text: "Movie" },
  releaseYear: { year: 1995 },
  ratingsSummary: { aggregateRating: 8.6, voteCount: 2083105 },
  genres: { genres: [{ text: "Crime" }, { text: "Drama" }] },
  primaryImage: { url: "https://m.media-amazon.com/images/M/x.jpg" },
  ...overrides,
});

const withFetch = async (impl, run) => {
  const original = globalThis.fetch;
  globalThis.fetch = impl;
  try {
    return await run();
  } finally {
    globalThis.fetch = original;
  }
};

test("only known ops and valid ids are accepted", async () => {
  assert.equal((await imdb.call("nope", {})).status, 400);
  assert.equal((await imdb.call("moreLikeThis", {})).error, "Invalid IMDb id");
  assert.equal((await imdb.call("moreLikeThis", { imdbId: "12" })).error, "Invalid IMDb id");
  assert.equal((await imdb.call("moreLikeThis", { imdbId: "tt123" })).error, "Invalid IMDb id");
});

test("the query asks for exactly what a card needs", () => {
  const query = _internal.MORE_LIKE_THIS_QUERY;
  assert.match(query, /moreLikeThisTitles\(first: \$first\)/);
  assert.match(query, /titleText \{ text \}/);
  assert.match(query, /ratingsSummary \{ aggregateRating voteCount \}/);
  assert.match(query, /primaryImage \{ url \}/);
});

test("the request carries the header the edge requires", () => {
  assert.equal(_internal.HEADERS["x-imdb-client-name"], "imdb-web-next");
  assert.equal(_internal.HEADERS["Content-Type"], "application/json");
});

test("a payload is reduced to the fields the app uses", () => {
  const shaped = _internal.shapeMoreLikeThis(titleData([{ node: node() }]));
  assert.deepEqual(shaped, {
    items: [
      {
        id: "tt0114369",
        title: "Se7en",
        titleType: "movie",
        year: 1995,
        rating: 8.6,
        votes: 2083105,
        genres: ["Crime", "Drama"],
        image: "https://m.media-amazon.com/images/M/x.jpg",
      },
    ],
  });
});

test("nodes without a usable id are dropped, the rest survive", () => {
  const shaped = _internal.shapeMoreLikeThis(
    titleData([{ node: { titleText: { text: "No id" } } }, { node: null }, { node: node() }]),
  );
  assert.equal(shaped.items.length, 1);
  assert.equal(shaped.items[0].id, "tt0114369");
});

test("missing optional fields become null or an empty list", () => {
  const shaped = _internal.shapeMoreLikeThis(titleData([{ node: { id: "tt0114369" } }]));
  assert.deepEqual(shaped.items[0], {
    id: "tt0114369",
    title: "",
    titleType: "",
    year: null,
    rating: null,
    votes: null,
    genres: [],
    image: null,
  });
});

test("a malformed payload is rejected as a whole", () => {
  assert.equal(_internal.shapeMoreLikeThis({}), null);
  assert.equal(_internal.shapeMoreLikeThis({ title: null }), null);
  assert.equal(_internal.shapeMoreLikeThis({ title: { moreLikeThisTitles: {} } }), null);
});

test("a successful call shapes, caches and then answers from the cache", async () => {
  _internal.setCacheFile(tmpFile());
  let calls = 0;
  const impl = async () => {
    calls += 1;
    return jsonResponse({ data: titleData([{ node: node() }]) });
  };

  const first = await withFetch(impl, () =>
    imdb.call("moreLikeThis", { imdbId: "tt0111161", first: 12 }),
  );
  assert.equal(first.ok, true);
  assert.equal(first.cached, false);
  assert.equal(first.data.items.length, 1);
  assert.equal(calls, 1);

  const second = await withFetch(impl, () =>
    imdb.call("moreLikeThis", { imdbId: "tt0111161", first: 12 }),
  );
  assert.equal(second.cached, true);
  assert.equal(calls, 1);
});

test("the second endpoint is tried when the first one cannot answer", async () => {
  _internal.setCacheFile(tmpFile());
  const seen = [];
  const impl = async (url) => {
    seen.push(url);
    if (seen.length === 1) throw new Error("network down");
    return jsonResponse({ data: titleData([{ node: node() }]) });
  };

  const result = await withFetch(impl, () =>
    imdb.call("moreLikeThis", { imdbId: "tt0111161" }),
  );
  assert.equal(result.ok, true);
  assert.deepEqual(seen, _internal.ENDPOINTS);
});

test("a rejected query is not retried on the other endpoint", async () => {
  _internal.setCacheFile(tmpFile());
  let calls = 0;
  const impl = async () => {
    calls += 1;
    return jsonResponse(
      { errors: [{ message: 'Cannot query field "nope"' }] },
      { ok: false, status: 400 },
    );
  };

  const result = await withFetch(impl, () =>
    imdb.call("moreLikeThis", { imdbId: "tt0111161" }),
  );
  assert.equal(result.ok, false);
  assert.match(result.error, /Cannot query field/);
  assert.equal(calls, 1);
});

test("a blocked request falls back to a stale entry instead of an empty shelf", async () => {
  const file = tmpFile();
  fs.writeFileSync(
    file,
    JSON.stringify({
      v: 1,
      entries: {
        "moreLikeThis:tt0111161:20": {
          ts: Date.now() - 30 * 24 * 60 * 60 * 1000,
          data: { items: [{ id: "tt0114369" }] },
        },
      },
    }),
  );
  _internal.setCacheFile(file);

  const result = await withFetch(
    async () => jsonResponse("<html>", { ok: false, status: 403 }),
    () => imdb.call("moreLikeThis", { imdbId: "tt0111161" }),
  );
  assert.equal(result.ok, true);
  assert.equal(result.stale, true);
  assert.equal(result.data.items[0].id, "tt0114369");
});

test("`first` is clamped to what the schema accepts", async () => {
  _internal.setCacheFile(tmpFile());
  let variables = null;
  const impl = async (_url, options) => {
    variables = JSON.parse(options.body).variables;
    return jsonResponse({ data: titleData([]) });
  };

  await withFetch(impl, () => imdb.call("moreLikeThis", { imdbId: "tt0111161", first: 9999 }));
  assert.equal(variables.first, _internal.MAX_FIRST);

  await withFetch(impl, () => imdb.call("moreLikeThis", { imdbId: "tt0111161", first: "x" }));
  assert.equal(variables.first, _internal.DEFAULT_FIRST);
});
