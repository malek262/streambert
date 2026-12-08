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

const node = (overrides = {}) => ({
  id: "tt0114369",
  titleText: { text: "Se7en" },
  titleType: { id: "movie" },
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

/** Every test starts from a clean cache, queue and block list. */
const fresh = () => {
  _internal.setCacheFile(tmpFile());
  _internal.reset();
};

// ── validation ───────────────────────────────────────────────────────────────

test("unknown operations and malformed arguments are refused", async () => {
  fresh();
  assert.equal((await imdb.call("nope", {})).status, 400);
  assert.equal((await imdb.call("moreLikeThis", {})).error, "Invalid IMDb id");
  assert.equal((await imdb.call("moreLikeThis", { imdbId: "tt123" })).error, "Invalid IMDb id");
  assert.equal((await imdb.call("title", { imdbId: "12" })).error, "Invalid IMDb id");
  assert.equal((await imdb.call("chart", { chartType: "NOPE" })).error, "Unknown chart type");
  assert.equal((await imdb.call("list", { listId: "tt0111161" })).error, "Invalid IMDb list id");
  assert.equal((await imdb.call("search", { term: "a" })).error, "Search term too short");
});

test("arguments are clamped to what the schema accepts", () => {
  assert.equal(
    _internal.buildRequest("moreLikeThis", { imdbId: "tt0111161", first: 9999 }).variables.first,
    50,
  );
  assert.equal(
    _internal.buildRequest("moreLikeThis", { imdbId: "tt0111161", first: "x" }).variables.first,
    20,
  );
  assert.equal(
    _internal.buildRequest("chart", { chartType: "TOP_RATED_MOVIES", first: 9999 }).variables
      .first,
    250,
  );
  assert.equal(
    _internal.buildRequest("list", { listId: "ls025718406", first: 9999 }).variables.first,
    100,
  );
  assert.equal(_internal.buildRequest("list", { listId: "ls025718406" }).variables.after, null);
});

// ── request shape ────────────────────────────────────────────────────────────

test("the request carries the headers a browser sends", () => {
  assert.equal(_internal.HEADERS["x-imdb-client-name"], "imdb-web-next-localized");
  assert.equal(_internal.HEADERS["Content-Type"], "application/json");
  assert.equal(_internal.HEADERS.Origin, "https://www.imdb.com");
  assert.equal(_internal.HEADERS.Referer, "https://www.imdb.com/");
  assert.match(_internal.HEADERS["User-Agent"], /Mozilla\/5\.0/);
});

test("every query is fixed and asks only for what the app reads", () => {
  assert.deepEqual(_internal.OPS.sort(), ["chart", "list", "moreLikeThis", "search", "title"]);
  assert.match(_internal.QUERIES.moreLikeThis, /moreLikeThisTitles\(first: \$first\)/);
  assert.match(_internal.QUERIES.chart, /chartTitles\(chart: \{ chartType: \$chartType \}/);
  assert.match(_internal.QUERIES.list, /titleListItemSearch\(first: \$first, after: \$after\)/);
  assert.match(_internal.QUERIES.search, /mainSearch\(first: \$first, options: \{ searchTerm: \$term/);
  assert.match(_internal.QUERIES.title, /metacritic \{ metascore \{ score reviewCount \} \}/);
});

// ── shaping ──────────────────────────────────────────────────────────────────

test("a title node is reduced to the fields a card needs", () => {
  assert.deepEqual(_internal.shapeTitleNode(node()), {
    id: "tt0114369",
    title: "Se7en",
    titleType: "movie",
    year: 1995,
    rating: 8.6,
    votes: 2083105,
    genres: ["Crime", "Drama"],
    image: "https://m.media-amazon.com/images/M/x.jpg",
  });
  assert.equal(_internal.shapeTitleNode({ titleText: { text: "No id" } }), null);
});

test("more-like-this keeps usable nodes and drops the rest", () => {
  const shaped = _internal.shapeMoreLikeThis({
    title: {
      moreLikeThisTitles: {
        edges: [{ node: { titleText: { text: "No id" } } }, { node: null }, { node: node() }],
      },
    },
  });
  assert.equal(shaped.items.length, 1);
  assert.equal(_internal.shapeMoreLikeThis({}), null);
});

test("title facts carry the enrichment fields", () => {
  const shaped = _internal.shapeTitle({
    title: {
      id: "tt0111161",
      titleText: { text: "The Shawshank Redemption" },
      titleType: { id: "movie", text: "Movie" },
      releaseYear: { year: 1994, endYear: null },
      runtime: { seconds: 8520 },
      ratingsSummary: { aggregateRating: 9.3, voteCount: 3272000 },
      metacritic: { metascore: { score: 82, reviewCount: 22 } },
      certificate: { rating: "R", country: { text: "United States" } },
      genres: { genres: [{ text: "Drama" }] },
      keywords: { edges: [{ node: { text: "prison" } }, { node: { text: "" } }] },
      spokenLanguages: { spokenLanguages: [{ text: "English" }] },
      countriesOfOrigin: { countries: [{ text: "United States" }] },
      productionStatus: { currentProductionStage: { text: "Released" } },
      plot: { plotText: { plainText: "Two imprisoned men bond over a number of years." } },
      awardNominations: { total: 21 },
    },
  });
  assert.equal(shaped.runtimeMinutes, 142);
  assert.equal(shaped.metacritic, 82);
  assert.equal(shaped.certificate, "R");
  assert.deepEqual(shaped.keywords, ["prison"]);
  assert.deepEqual(shaped.languages, ["English"]);
  assert.equal(shaped.awardNominations, 21);
  assert.equal(shaped.endYear, null);
  assert.equal(_internal.shapeTitle({ title: null }), null);
});

test("a chart keeps the rank of every entry", () => {
  const shaped = _internal.shapeChart({
    chartTitles: {
      total: 250,
      edges: [
        { currentRank: 1, node: node({ id: "tt0111161" }) },
        { currentRank: 2, node: node({ id: "tt0068646" }) },
      ],
    },
  });
  assert.equal(shaped.total, 250);
  assert.deepEqual(shaped.items.map((item) => item.rank), [1, 2]);
  assert.equal(_internal.shapeChart({ chartTitles: {} }), null);
});

test("a list keeps its name, total and cursor", () => {
  const shaped = _internal.shapeList({
    list: {
      id: "ls025718406",
      name: { originalText: "Best Crime/Mafia movies" },
      titleListItemSearch: {
        total: 49,
        pageInfo: { hasNextPage: true, endCursor: "abc" },
        edges: [{ title: node() }, { title: null }],
      },
    },
  });
  assert.equal(shaped.name, "Best Crime/Mafia movies");
  assert.equal(shaped.total, 49);
  assert.equal(shaped.hasNextPage, true);
  assert.equal(shaped.endCursor, "abc");
  assert.equal(shaped.items.length, 1);
  assert.equal(_internal.shapeList({ list: { id: "ls1" } }), null);
});

test("search keeps only title entities", () => {
  const shaped = _internal.shapeSearch({
    mainSearch: {
      edges: [
        { node: { entity: { __typename: "Name", id: "nm0000151" } } },
        { node: { entity: node() } },
      ],
    },
  });
  assert.equal(shaped.items.length, 1);
  assert.equal(shaped.items[0].id, "tt0114369");
  assert.equal(_internal.shapeSearch({}), null);
});

// ── transport ────────────────────────────────────────────────────────────────

test("a successful call shapes, caches and then answers from the cache", async () => {
  fresh();
  let calls = 0;
  const impl = async () => {
    calls += 1;
    return jsonResponse({
      data: { title: { moreLikeThisTitles: { edges: [{ node: node() }] } } },
    });
  };

  const first = await withFetch(impl, () =>
    imdb.call("moreLikeThis", { imdbId: "tt0111161", first: 12 }),
  );
  assert.equal(first.ok, true);
  assert.equal(first.cached, false);
  assert.equal(calls, 1);

  const second = await withFetch(impl, () =>
    imdb.call("moreLikeThis", { imdbId: "tt0111161", first: 12 }),
  );
  assert.equal(second.cached, true);
  assert.equal(calls, 1);
});

test("the live endpoint is tried when the cached one cannot answer", async () => {
  fresh();
  const seen = [];
  const impl = async (url) => {
    seen.push(url);
    if (seen.length === 1) throw new Error("network down");
    return jsonResponse({ data: { mainSearch: { edges: [{ node: { entity: node() } }] } } });
  };

  const result = await withFetch(impl, () => imdb.call("search", { term: "seven" }));
  assert.equal(result.ok, true);
  assert.deepEqual(seen, _internal.ENDPOINTS);
});

test("a rejected query is not retried on the other endpoint", async () => {
  fresh();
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

test("a domain error is reported without touching the other endpoint", async () => {
  fresh();
  let calls = 0;
  const impl = async () => {
    calls += 1;
    return jsonResponse({
      data: { list: null },
      errors: [{ message: "ls009921623 is not a Titles list" }],
    });
  };

  const result = await withFetch(impl, () => imdb.call("list", { listId: "ls009921623" }));
  assert.equal(result.ok, false);
  assert.match(result.error, /not a Titles list/);
  assert.equal(calls, 1);
  assert.equal(_internal.isBlocked(_internal.ENDPOINTS[0]), false);
});

test("a 403 blocks that endpoint and the next one answers", async () => {
  fresh();
  const seen = [];
  const impl = async (url) => {
    seen.push(url);
    if (seen.length === 1) return jsonResponse("<html>", { ok: false, status: 403 });
    return jsonResponse({ data: { mainSearch: { edges: [{ node: { entity: node() } }] } } });
  };

  const result = await withFetch(impl, () => imdb.call("search", { term: "seven" }));
  assert.equal(result.ok, true);
  assert.equal(_internal.isBlocked(_internal.ENDPOINTS[0]), true);

  // The blocked endpoint is skipped, so only the live one is contacted. A new
  // term is used because the first answer is already cached.
  seen.length = 0;
  await withFetch(impl, () => imdb.call("search", { term: "eight" }));
  assert.deepEqual(seen, [_internal.ENDPOINTS[1]]);
});

test("a blocked request falls back to a stale entry instead of an empty shelf", async () => {
  const file = tmpFile();
  fs.writeFileSync(
    file,
    JSON.stringify({
      v: 2,
      entries: {
        "moreLikeThis:tt0111161:20": {
          ts: Date.now() - 30 * 24 * 60 * 60 * 1000,
          data: { items: [{ id: "tt0114369" }] },
        },
      },
    }),
  );
  _internal.setCacheFile(file);
  _internal.reset();

  const result = await withFetch(
    async () => jsonResponse("<html>", { ok: false, status: 403 }),
    () => imdb.call("moreLikeThis", { imdbId: "tt0111161" }),
  );
  assert.equal(result.ok, true);
  assert.equal(result.stale, true);
  assert.equal(result.data.items[0].id, "tt0114369");
});

test("requests are sent one at a time", async () => {
  fresh();
  const events = [];
  const impl = async () => {
    events.push("start");
    await new Promise((resolve) => setTimeout(resolve, 20));
    events.push("end");
    return jsonResponse({ data: { mainSearch: { edges: [] } } });
  };

  await withFetch(impl, () =>
    Promise.all([
      imdb.call("search", { term: "alpha" }),
      imdb.call("search", { term: "bravo" }),
    ]),
  );
  assert.deepEqual(events, ["start", "end", "start", "end"]);
});
