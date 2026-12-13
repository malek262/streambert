import assert from "node:assert/strict";
import test from "node:test";
import { normalizeProviderName, providerBrand } from "../src/utils/providerNames.mjs";

test("provider and network variants use a common brand without conflating add-ons", () => {
  assert.equal(providerBrand("Netflix Standard with Ads"), "netflix");
  assert.equal(providerBrand("Apple TV+"), providerBrand("Apple TV Plus"));
  assert.equal(providerBrand("Amazon Prime Video"), providerBrand("Prime Video"));
  assert.notEqual(providerBrand("HBO"), providerBrand("HBO Max"));
});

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
