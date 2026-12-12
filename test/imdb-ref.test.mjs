import assert from "node:assert/strict";
import test from "node:test";
import {
  IMDB_CHART_ROWS,
  imdbRowLabel,
  isImdbRow,
  parseImdbListReference,
  sanitizeImdbRow,
} from "../src/utils/imdbRef.mjs";

test("a list reference is accepted in every shape a user pastes", () => {
  assert.deepEqual(parseImdbListReference("https://www.imdb.com/list/ls025718406/"), {
    listId: "ls025718406",
  });
  assert.deepEqual(
    parseImdbListReference("www.imdb.com/list/ls025718406/?ref_=tt_rls_2"),
    { listId: "ls025718406" },
  );
  assert.deepEqual(parseImdbListReference("  ls025718406  "), { listId: "ls025718406" });
  assert.deepEqual(parseImdbListReference("LS025718406"), { listId: "ls025718406" });
});

test("anything that is not an IMDb list is refused", () => {
  assert.equal(parseImdbListReference(""), null);
  assert.equal(parseImdbListReference("https://mdblist.com/lists/user/slug"), null);
  assert.equal(parseImdbListReference("https://www.imdb.com/title/tt0111161/"), null);
  assert.equal(parseImdbListReference("ls123"), null);
  assert.equal(parseImdbListReference("ls025718406abc"), null);
});

test("the chart catalogue is complete and typed", () => {
  assert.equal(IMDB_CHART_ROWS.length, 4);
  for (const row of IMDB_CHART_ROWS) {
    assert.equal(row.kind, "imdbchart");
    assert.match(row.chartType, /^[A-Z_]+$/);
    assert.ok(row.mediaType === "movie" || row.mediaType === "tv");
    assert.ok(row.label && row.labelKey);
  }
  assert.equal(new Set(IMDB_CHART_ROWS.map((row) => row.id)).size, 4);
});

test("a list row is stored with a fallback label", () => {
  const row = sanitizeImdbRow({ kind: "imdblist", listId: "ls025718406" });
  assert.equal(row.kind, "imdblist");
  assert.equal(row.source, "imdb");
  assert.equal(row.custom, true);
  assert.equal(row.mediaType, "mixed");
  assert.equal(row.limit, 60);
  assert.equal(row.label, "IMDb list ls025718406");
  assert.equal(row.id, "custom:imdb-ls025718406");
});

test("a search row keeps the term and a readable label", () => {
  const row = sanitizeImdbRow({
    kind: "imdbsearch",
    term: "  blade   runner ",
    mediaType: "movie",
    limit: 500,
  });
  assert.equal(row.term, "blade runner");
  assert.equal(row.mediaType, "movie");
  assert.equal(row.limit, 200);
  assert.equal(row.label, "IMDb: blade runner");
});

test("an explicit label wins over the generated one", () => {
  const row = sanitizeImdbRow({
    kind: "imdblist",
    listId: "ls025718406",
    label: "Crime classics",
  });
  assert.equal(row.label, "Crime classics");
});

test("unusable rows are refused", () => {
  assert.equal(sanitizeImdbRow(null), null);
  assert.equal(sanitizeImdbRow({ kind: "mdblist" }), null);
  assert.equal(sanitizeImdbRow({ kind: "imdblist", listId: "nope" }), null);
  assert.equal(sanitizeImdbRow({ kind: "imdbsearch", term: "a" }), null);
  assert.equal(sanitizeImdbRow({ kind: "imdbchart" }), null);
});

test("the row kinds this module owns are recognised", () => {
  assert.equal(isImdbRow({ kind: "imdblist" }), true);
  assert.equal(isImdbRow({ kind: "imdbsearch" }), true);
  assert.equal(isImdbRow({ kind: "imdbchart" }), true);
  assert.equal(isImdbRow({ kind: "mdblist" }), false);
  assert.equal(isImdbRow(null), false);
  assert.equal(imdbRowLabel({ kind: "imdbchart" }), "IMDb");
});
