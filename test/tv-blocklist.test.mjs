// The TV blocklist is generated from the desktop's own list in index.js, so a
// new ad host blocked on the desktop reaches the TV build. This pins the
// generated Kotlin file against index.js and against the two entries the
// providers in the field depend on.

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { buildKotlin } from "../scripts/gen-blocklist.mjs";

const index = readFileSync(new URL("../index.js", import.meta.url), "utf8");
const kotlin = readFileSync(
  new URL(
    "../android/app/src/main/java/com/streambert/tv/net/BlockedHosts.kt",
    import.meta.url,
  ),
  "utf8",
);

test("the generated Kotlin blocklist matches index.js", () => {
  assert.equal(kotlin, buildKotlin(index));
});

test("the ad hosts the providers use are on the list", () => {
  for (const pattern of [
    '"*://hai8g.com/*"',
    '"*://*.hai8g.com/*"',
    '"*://doubleclick.net/*"',
    '"*://*.googlesyndication.com/*"',
  ]) {
    assert.ok(kotlin.includes(pattern), `${pattern} must stay blocked`);
  }
});
