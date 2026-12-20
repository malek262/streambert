import assert from "node:assert/strict";
import test from "node:test";
import {
  entryMediaType,
  entryReleaseDate,
  entrySortValue,
  entryToItem,
  imagePath,
  itemsFromEntries,
  listGenreVocabulary,
  listMediaTypes,
  normalizeEntryRatings,
} from "../src/utils/mdblistEntry.mjs";

test("media type is normalised whatever the payload says", () => {
  assert.equal(entryMediaType({ mediatype: "show" }), "show");
  assert.equal(entryMediaType({ type: "tv" }), "show");
  assert.equal(entryMediaType({ mediatype: "series" }), "show");
  // the array an entry arrived in decides when the field is missing
  assert.equal(entryMediaType({ _source: "shows" }), "show");
  assert.equal(entryMediaType({ _source: "movies" }), "movie");
  assert.equal(entryMediaType({ mediatype: "movie" }), "movie");
  assert.equal(entryMediaType({}), "movie");
});

test("artwork is accepted as a TMDB path or a full URL", () => {
  assert.equal(
    imagePath("https://image.tmdb.org/t/p/original/lxM6kqilAdpdhqUl2biYp5frUxE.jpg"),
    "/lxM6kqilAdpdhqUl2biYp5frUxE.jpg",
  );
  assert.equal(imagePath("/WGRQ8FpjkDTzivQJ43t94bOuY0.jpg"), "/WGRQ8FpjkDTzivQJ43t94bOuY0.jpg");
  assert.equal(imagePath("https://example.com/poster.jpg"), null);
  assert.equal(imagePath(null), null);
});

test("an entry becomes a card item without asking TMDB anything", () => {
  const item = entryToItem({
    id: 917496,
    ids: { tmdb: 917496, imdb: "tt2049403" },
    mediatype: "show",
    title: "Beetlejuice",
    release_year: 2024,
    poster: "/abc.jpg",
    genres: ["Comedy", "Fantasy"],
    description: "A ghost story.",
    ratings: [
      { source: "imdb", value: 7.4, score: 74, votes: 1200 },
      { source: "tomatoes", value: 85, score: 85, votes: null },
    ],
  });
  assert.equal(item.id, 917496);
  assert.equal(item.media_type, "tv");
  assert.equal(item.title, "Beetlejuice");
  assert.equal(item.first_air_date, "2024-01-01");
  assert.equal(item.poster_path, "/abc.jpg");
  assert.equal(item.overview, "A ghost story.");
  assert.deepEqual(item.genre_ids, ["Comedy", "Fantasy"]);
  assert.equal(item._ratings.imdb.value, 7.4);
  assert.equal(item._ratings.tomatoes.value, 85);
  assert.equal(item.imdb_id, "tt2049403");
  assert.equal(item._fromMdblist, true);
});

test("entries without a usable id are dropped", () => {
  assert.equal(entryToItem({ title: "No id" }), null);
  assert.deepEqual(itemsFromEntries([{ id: 0, title: "x" }, { id: 5, title: "y" }]).map((i) => i.id), [5]);
});

test("sort values come from the payload", () => {
  const entry = {
    rank: 3,
    title: "Dune",
    release_year: 2021,
    score: 88,
    score_average: 81,
    runtime: 155,
    ratings: [
      { source: "imdb", value: 8.1, votes: 900000 },
      { source: "metacritic", value: 74, score: 74 },
    ],
  };
  assert.equal(entrySortValue(entry, "rank"), 3);
  assert.equal(entrySortValue(entry, "score"), 88);
  assert.equal(entrySortValue(entry, "scoreAverage"), 81);
  assert.equal(entrySortValue(entry, "imdbrating"), 8.1);
  assert.equal(entrySortValue(entry, "imdbvotes"), 900000);
  assert.equal(entrySortValue(entry, "metacritic"), 74);
  assert.equal(entrySortValue(entry, "runtime"), 155);
  assert.equal(entrySortValue(entry, "title"), "dune");
  assert.equal(entrySortValue(entry, "release"), Date.parse("2021-01-01"));
  // nothing in the payload backs these
  assert.equal(entrySortValue(entry, "budget"), null);
  assert.equal(entrySortValue(entry, "imdbpopular"), null);
});

test("the genre vocabulary is ordered by how often it appears", () => {
  const entries = [
    { genres: ["Drama", "Crime"] },
    { genres: ["Drama"] },
    { genres: ["Comedy", "Drama"] },
  ];
  assert.deepEqual(
    listGenreVocabulary(entries).map((genre) => genre.name),
    ["Drama", "Comedy", "Crime"],
  );
  assert.deepEqual([...listMediaTypes([{ mediatype: "movie" }, { type: "tv" }])].sort(), ["movie", "show"]);
});

test("ratings without a value are dropped", () => {
  assert.deepEqual(normalizeEntryRatings([{ source: "imdb", value: " ", score: 83 }]), {
    imdb: { value: 8.3, score: 83, votes: null },
  });
  assert.equal(normalizeEntryRatings([{ source: "imdb", value: null, score: null }]), null);
  assert.equal(normalizeEntryRatings(null), null);
  assert.deepEqual(normalizeEntryRatings([{ source: "imdb", value: 7 }]), {
    imdb: { value: 7, score: null, votes: null },
  });
});

test("blank ratings stay missing while a real zero and a fallback score survive", () => {
  assert.deepEqual(
    normalizeEntryRatings([
      { source: "imdb", value: " ", score: "" },
      { source: "tomatoes", value: 0, votes: "  " },
      { source: "trakt", value: "  ", score: 87 },
    ]),
    {
      tomatoes: { value: 0, score: null, votes: null },
      trakt: { value: null, score: 87, votes: null },
    },
  );
});

test("a release date is only invented from the year when none is given", () => {
  assert.equal(entryReleaseDate({ released: "2024-10-01" }), "2024-10-01");
  assert.equal(entryReleaseDate({ release_year: 2024 }), "2024-01-01");
  assert.equal(entryReleaseDate({}), null);
});
