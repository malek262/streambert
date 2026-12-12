import assert from "node:assert/strict";
import test from "node:test";
import { normalizeProviderName } from "../src/utils/providerNames.mjs";

test("ad-supported and channel variants collapse to their brand", () => {
  assert.equal(normalizeProviderName("Netflix Standard with Ads"), "Netflix");
  assert.equal(normalizeProviderName("Netflix (with ads)"), "Netflix");
  assert.equal(normalizeProviderName("Max Amazon Channel"), "Max");
  assert.equal(normalizeProviderName("Apple TV+"), "Apple TV+");
  assert.equal(normalizeProviderName("  Disney   Plus "), "Disney Plus");
});

test("names without a variant are returned unchanged", () => {
  assert.equal(normalizeProviderName("Netflix"), "Netflix");
  assert.equal(normalizeProviderName("Amazon Prime Video"), "Amazon Prime Video");
  assert.equal(normalizeProviderName(""), "");
  assert.equal(normalizeProviderName(null), "");
});
