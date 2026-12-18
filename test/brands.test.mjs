import assert from "node:assert/strict";
import test from "node:test";
import { MAX_BRAND_LOGOS, pickBrandLogos } from "../src/utils/brands.mjs";

const entry = (id, name, logo = `/logo${id}.png`) => ({ id, name, logo_path: logo });

test("a series shows its network, not its production companies", () => {
  const data = {
    networks: [entry(213, "Netflix")],
    production_companies: [entry(1, "Sirena Studio"), entry(2, "Daeil Broadcasting")],
  };

  assert.deepEqual(pickBrandLogos(data, "tv"), {
    kind: "network",
    logos: [{ id: 213, name: "Netflix", logo: "/logo213.png" }],
  });
});

test("a film shows its production companies", () => {
  const data = {
    networks: [entry(213, "Netflix")],
    production_companies: [entry(1, "Legendary Pictures")],
  };

  assert.deepEqual(pickBrandLogos(data, "movie"), {
    kind: "production",
    logos: [{ id: 1, name: "Legendary Pictures", logo: "/logo1.png" }],
  });
});

test("a series without a network falls back to its companies", () => {
  const data = { networks: [], production_companies: [entry(7, "Studio Dragon")] };

  assert.equal(pickBrandLogos(data, "tv")?.kind, "production");
});

test("a title with neither has no row", () => {
  assert.equal(pickBrandLogos({}, "tv"), null);
  assert.equal(pickBrandLogos({ networks: [], production_companies: [] }, "movie"), null);
  assert.equal(pickBrandLogos(null, "movie"), null);
});

test("one entry per brand, in TMDB order, capped", () => {
  const data = {
    networks: [
      entry(1, "Netflix"),
      entry(2, "Netflix Standard with Ads"),
      entry(3, "Apple TV+"),
      entry(4, "tvN"),
      entry(5, "JTBC"),
    ],
  };

  const { logos } = pickBrandLogos(data, "tv");
  assert.deepEqual(
    logos.map((logo) => logo.name),
    ["Netflix", "Apple TV+", "tvN"],
  );
  assert.equal(logos.length, MAX_BRAND_LOGOS);
});

test("an entry without a usable name is dropped", () => {
  const data = { production_companies: [{ id: 1, name: "  " }, entry(2, "A24")] };

  assert.deepEqual(
    pickBrandLogos(data, "movie").logos.map((logo) => logo.id),
    [2],
  );
});
