import assert from "node:assert/strict";
import test from "node:test";
import {
  jobState,
  jobsOfSeries,
  truncatePath,
  fileExtension,
  fileName,
  formatBytes,
  groupSeries,
  languageLabel,
  missingEpisodes,
  parseSize,
} from "../src/utils/downloadSeries.mjs";

const episode = (over = {}) => ({
  id: over.id || "e1",
  name: "Show S01 E01",
  mediaType: "tv",
  tmdbId: 42,
  mediaId: 42,
  seriesName: "Show",
  season: 1,
  episode: 1,
  status: "completed",
  filePath: "/videos/Show/Season 01/Show S01 E01.mp4",
  size: "1.00 GB",
  subtitlePaths: [],
  ...over,
});

test("reads a size string, and reads nothing from a string without one", () => {
  assert.equal(parseSize("1.00 GB"), 1073741824);
  assert.equal(parseSize("512 MB"), 536870912);
  assert.equal(parseSize("340 MB / 1.2 GB"), 340 * 1024 * 1024);
  assert.equal(parseSize(""), 0);
  assert.equal(parseSize(null), 0);
  assert.equal(parseSize("unknown"), 0);
});

test("writes bytes the way the page shows them", () => {
  assert.equal(formatBytes(1073741824), "1.00 GB");
  assert.equal(formatBytes(5 * 1024 * 1024), "5.0 MB");
  assert.equal(formatBytes(0), "");
  assert.equal(formatBytes(undefined), "");
});

test("reads the container and the file name off a path", () => {
  assert.equal(fileExtension("/a/b/Show S01 E01.mp4"), "MP4");
  assert.equal(fileExtension("C:\\videos\\Show S01 E01.ts"), "TS");
  assert.equal(fileExtension(""), "");
  assert.equal(fileName("/a/b/Show S01 E01.ar.srt"), "Show S01 E01.ar.srt");
  assert.equal(fileName("C:\\a\\b.mkv"), "b.mkv");
});

test("names a language the way a reader knows it", () => {
  assert.equal(languageLabel("ar"), "Arabic");
  assert.equal(languageLabel("en-US"), "English");
  assert.equal(languageLabel(""), "");
  assert.equal(languageLabel("zzz"), "ZZZ");
});

test("groups the episodes of a series into seasons", () => {
  const series = groupSeries([
    episode({ id: "a", episode: 2, size: "500 MB" }),
    episode({ id: "b", episode: 1 }),
    episode({ id: "c", season: 2, episode: 1, filePath: "/videos/Show/Season 02/Show S02 E01.mkv", size: "700 MB" }),
    episode({ id: "m", mediaType: "movie", season: null, name: "A Movie" }),
  ]);

  assert.equal(series.length, 1);
  const [show] = series;
  assert.equal(show.key, "42");
  assert.equal(show.name, "Show");
  assert.deepEqual(show.seasons.map((season) => season.number), [1, 2]);
  assert.deepEqual(show.seasons[0].entries.map((entry) => entry.episode), [1, 2]);
  assert.equal(show.episodeCount, 3);
  assert.equal(show.onDiskCount, 3);
  assert.equal(show.size, parseSize("1 GB") + parseSize("500 MB") + parseSize("700 MB"));
});

test("a series keeps the poster and the server of its first episode that has them", () => {
  const [show] = groupSeries([
    episode({ id: "a", posterPath: null, sourceId: null }),
    episode({ id: "b", episode: 2, posterPath: "/poster.jpg", sourceId: "akwam" }),
  ]);
  assert.equal(show.posterPath, "/poster.jpg");
  assert.equal(show.sourceId, "akwam");
});

test("only the episodes on disk weigh anything", () => {
  const [show] = groupSeries([
    episode({ id: "a", status: "queued", filePath: null, size: "" }),
    episode({ id: "b", episode: 2, status: "downloading", filePath: null, size: "300 MB / 1 GB" }),
  ]);
  assert.equal(show.episodeCount, 2);
  assert.equal(show.onDiskCount, 0);
  assert.equal(show.size, 0);
});

test("a series without a TMDB id falls back to its name", () => {
  const [show] = groupSeries([
    { id: "a", name: "Odd Show S01 E01", mediaType: "tv", season: 1, episode: 1, status: "completed", filePath: "/x.mp4", size: "1 GB" },
  ]);
  assert.equal(show.key, "Odd Show S01 E01");
  assert.equal(show.name, "Odd Show");
  assert.equal(show.tmdbId, null);
});

test("an entry that is not a series episode is left out", () => {
  assert.deepEqual(groupSeries([{ id: "m", mediaType: "movie", season: null }]), []);
  assert.deepEqual(groupSeries([{ id: "x", mediaType: "tv", season: null }]), []);
  assert.deepEqual(groupSeries(null), []);
});

test("the missing episodes are the ones with no entry at all", () => {
  const season = [{ number: 1 }, { number: 2 }, { number: 3 }, { number: 4 }];
  const entries = [episode({ episode: 1 }), episode({ id: "q", episode: 3, status: "queued", filePath: null })];
  assert.deepEqual(
    missingEpisodes(season, entries).map((item) => item.number),
    [2, 4],
  );
  assert.deepEqual(missingEpisodes([], entries), []);
  assert.deepEqual(missingEpisodes(season, []).map((item) => item.number), [1, 2, 3, 4]);
});

test("jobState names a job that waits for its time", () => {
  assert.equal(jobState({ status: "queued", startAt: 5 }), "scheduled");
  assert.equal(jobState({ status: "queued", startAt: null }), "queued");
  assert.equal(jobState({ status: "running" }), "running");
  assert.equal(jobState(null), "queued");
});

test("jobsOfSeries keeps the unfinished jobs of one series", () => {
  const jobs = [
    { id: "a", tmdbId: 1001, status: "queued", startAt: 5 },
    { id: "b", tmdbId: 1001, status: "done" },
    { id: "c", tmdbId: 1001, status: "cancelled" },
    { id: "d", tmdbId: 2002, status: "running" },
    { id: "e", seriesName: "Harbor Lights", status: "queued" },
    { id: "f", seriesName: "The Long Night", status: "running" },
  ];
  const byId = jobsOfSeries(jobs, { tmdbId: 1001, name: "The Long Night" });
  assert.deepEqual(byId.map((job) => job.id), ["a", "f"]);
  const byName = jobsOfSeries(jobs, { name: "The Long Night" });
  assert.deepEqual(byName.map((job) => job.id), ["f"]);
  assert.deepEqual(jobsOfSeries(null, { name: "x" }), []);
});

test("truncatePath keeps whole folders and the file name", () => {
  const path = "/home/malek/Videos/Streambert/The Long Night/Season 02/The Long Night S02E03 (sample).mkv";
  assert.equal(truncatePath(path, 200), path);
  const short = truncatePath(path, 84);
  assert.equal(
    short,
    "/home/malek/Videos/Streambert/The Long Night/…/The Long Night S02E03 (sample).mkv",
  );
  assert.ok(short.length <= 84);
  assert.ok(!/\w…\w/.test(short));
  assert.equal(truncatePath("/a/b/verylongfilename.mkv", 12), "…/verylongfilename.mkv");
  assert.equal(truncatePath("", 10), "");
});
