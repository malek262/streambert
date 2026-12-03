import assert from "node:assert/strict";
import test from "node:test";
import {
  absoluteUrl,
  anchorTitle,
  attr,
  collectAnchors,
  extractJsonLd,
  findJsonLdValue,
  findUrl,
  metaContent,
  safeJsonParse,
} from "../src/utils/arabicHtml.mjs";

test("reads attributes and resolves relative URLs", () => {
  assert.equal(attr(' href="x" data-id="7"', "data-id"), "7");
  assert.equal(attr("href='y'", "href"), "y");
  assert.equal(attr("", "href"), null);
  assert.equal(absoluteUrl("https://a.b/c/", "d/e"), "https://a.b/c/d/e");
  assert.equal(absoluteUrl("https://a.b", "https://x.y/z"), "https://x.y/z");
  assert.equal(absoluteUrl(null, "rel"), "rel");
});

test("collects anchors and prefers the clean label over card text", () => {
  const html = `
    <a href="/film/x" class="show-card">
      <img src="p.jpg" alt="فيلم Spider Man 2018 مترجم">
      <div class="card-content">الحلقة 4 مسلسلات اجنبي مسلسل The Institute الموسم الثاني تدور قصه المسلسل حول لوك</div>
    </a>
    <a href="/watch/y"><img alt="play"></a>
    <a href="/watch/z">--&gt;</a>`;
  const anchors = collectAnchors(html);
  assert.equal(anchors.length, 3);
  assert.equal(anchorTitle(anchors[0]), "فيلم Spider Man 2018 مترجم");
  // decorative anchors carry no usable title
  assert.equal(anchorTitle(anchors[1]), null);
  assert.equal(anchorTitle(anchors[2]), null);
});

test("truncates very long anchor text", () => {
  const long = "عنوان ".repeat(80);
  const [anchor] = collectAnchors(`<a href="/x">${long}</a>`);
  const title = anchorTitle(anchor);
  assert.ok(title.length <= 161, `length ${title.length}`);
  assert.ok(title.endsWith("…"));
});

test("reads JSON-LD, meta tags and URLs", () => {
  const html = `
    <script type="application/ld+json">{"@graph":[{"@type":"VideoObject","contentUrl":"https://cdn/x.mp4"}]}</script>
    <meta name="token" content="abc123">
    <video src="https://cdn/poster.jpg"></video>`;
  assert.equal(findJsonLdValue(extractJsonLd(html), "contentUrl"), "https://cdn/x.mp4");
  assert.equal(metaContent(html, "token"), "abc123");
  assert.equal(metaContent(html, "missing"), null);
  assert.equal(findUrl(html, (url) => url.endsWith(".mp4")), "https://cdn/x.mp4");
  assert.equal(findUrl(html, (url) => url.endsWith(".jpg")), "https://cdn/poster.jpg");
  assert.equal(findUrl(html, (url) => url.endsWith(".mkv")), null);
  assert.deepEqual(safeJsonParse('{"a":1}'), { a: 1 });
  assert.equal(safeJsonParse("nope"), null);
  assert.equal(safeJsonParse({ a: 1 }).a, 1);
});
