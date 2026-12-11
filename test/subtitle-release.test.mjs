import assert from "node:assert/strict";
import test from "node:test";
import { matchRelease, releaseProfile } from "../src/utils/subtitleRelease.mjs";
import { rankSubtitles } from "../src/utils/subtitleRank.mjs";

const row = (release, extra = {}) => ({
  file_id: release,
  release,
  language: "en",
  ...extra,
});

test("a release name says where the file came from and which cut it is", () => {
  assert.equal(releaseProfile("Movie.2024.1080p.WEB-DL.DDP5.1").source, "webdl");
  assert.equal(releaseProfile("Movie.2024.2160p.BluRay.REMUX").source, "remux");
  assert.equal(releaseProfile("Movie.2024.720p.WEBRip.x264").source, "webrip");
  assert.equal(releaseProfile("Movie.2024.1080p.HDTV.x264").source, "hdtv");
  assert.equal(releaseProfile("HubCloud | 1080p | 1.72 GB | WEB-DL").resolution, 1080);
  assert.equal(releaseProfile("Some.Movie.4K.HDR").resolution, 2160);
  assert.deepEqual(releaseProfile("Movie.EXTENDED.1080p.WEB-DL").cuts, ["extended"]);
  assert.deepEqual(releaseProfile("Movie.1080p").cuts, []);
});

test("a subtitle made for another release is a conflict, not a close match", () => {
  const playing = "HubCloud | 1080p | 1.72 GB | WEB-DL";
  assert.equal(matchRelease(row("Movie.2024.1080p.WEB-DL.x264"), playing).verdict, "exact");
  // same family, different rip: usually the same timeline
  assert.equal(matchRelease(row("Movie.2024.1080p.WEBRip.x264"), playing).verdict, "close");
  // another family: the intro and logos differ
  assert.equal(matchRelease(row("Movie.2024.1080p.BluRay.x264"), playing).verdict, "conflict");
  // one side names a cut the other does not have
  assert.equal(matchRelease(row("Movie.2024.EXTENDED.1080p.WEB-DL"), playing).verdict, "conflict");
  assert.equal(matchRelease(row("Movie.2024.1080p.WEB-DL"), "Movie.EXTENDED.1080p.WEB-DL").verdict, "conflict");
  assert.equal(
    matchRelease(row("Movie.2024.EXTENDED.1080p.WEB-DL"), "Movie.EXTENDED.1080p.WEB-DL").verdict,
    "exact",
  );
  // nothing to compare with
  assert.deepEqual(matchRelease(row("Movie.2024.1080p.WEB-DL"), ""), { score: 0, verdict: "unknown" });
});

test("rows are ordered for the file that is playing, not by popularity alone", () => {
  const rows = [
    row("Movie.2024.1080p.BluRay.x264", { download_count: 9000 }),
    row("Movie.2024.1080p.WEB-DL.DDP5.1", { download_count: 900 }),
    row("Movie.2024.1080p.WEBRip.x264", { download_count: 50 }),
  ];
  const ranked = rankSubtitles(rows, { playingRelease: "HubCloud | 1080p | WEB-DL" });
  assert.deepEqual(
    ranked.map((entry) => entry.release_match),
    ["exact", "close", "conflict"],
  );
  assert.ok(ranked[0].score > ranked[1].score && ranked[1].score > ranked[2].score);

  // Without a playing file the order falls back to the other signals.
  const blind = rankSubtitles(rows, {});
  assert.equal(blind[0].release, "Movie.2024.1080p.BluRay.x264");
  assert.ok(blind.every((entry) => entry.release_match === "unknown"));
});

test("machine rows are still dropped and image subtitles never offered", () => {
  const rows = [
    row("Movie.2024.1080p.WEB-DL", { ai_translated: true }),
    row("Movie.2024.1080p.WEB-DL", { format: "sup" }),
    row("Movie.2024.1080p.WEB-DL"),
  ];
  const ranked = rankSubtitles(rows, { playingRelease: "Movie.1080p.WEB-DL" });
  assert.equal(ranked.length, 1);
  assert.equal(ranked[0].ai_translated, undefined);
});
