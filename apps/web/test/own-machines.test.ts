import { existsSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { OWN_MACHINES } from "../src/lib/ownMachines";
import { categoryOf, packName } from "../src/lib/packs";
import { pouchFace } from "../src/lib/pouchFace";

// Read from the partner portal on 2026-12-16: every machine Kasor adopted, at 2% of its price.
const PORTAL: [code: string, category: string, price: number][] = [
  ["yu07w_vortex_25", "pokemon", 25],
  ["yu07w_amber_50", "pokemon", 50],
  ["yu07w_delta_100", "pokemon", 100],
  ["yu07w_comet_250", "pokemon", 250],
  ["yu07w_orbit_500", "pokemon", 500],
  ["yu07w_dune_50", "onepiece", 50],
  ["yu07w_raven_100", "onepiece", 100],
  ["yu07w_cobalt_250", "onepiece", 250],
  ["yu07w_ivory_500", "onepiece", 500],
  ["yu07w_summit_25", "sports", 25],
  ["yu07w_maple_50", "sports", 50],
  ["yu07w_verde_100", "sports", 100],
  ["yu07w_jetty_250", "sports", 250],
  ["yu07w_basalt_500", "sports", 500],
  ["yu07w_crest_25", "basketball", 25],
  ["yu07w_comet_50", "basketball", 50],
  ["yu07w_flint_100", "basketball", 100],
  ["yu07w_gale_250", "basketball", 250],
  ["yu07w_kite_500", "basketball", 500],
  ["yu07w_quill_25", "soccer", 25],
  ["yu07w_yonder_50", "soccer", 50],
  ["yu07w_summit_100", "soccer", 100],
  ["yu07w_quartz_250", "soccer", 250],
  ["yu07w_delta_500", "soccer", 500],
  ["yu07w_mesa_25", "football", 25],
  ["yu07w_nimbus_50", "football", 50],
  ["yu07w_orbit_100", "football", 100],
  ["yu07w_zephyr_250", "football", 250],
  ["yu07w_lagoon_500", "football", 500],
  ["yu07w_dune_25", "baseball", 25],
  ["yu07w_lynx_50", "baseball", 50],
  ["yu07w_kite_100", "baseball", 100],
  ["yu07w_willow_250", "baseball", 250],
  ["yu07w_quartz_500", "baseball", 500],
];

describe("Kasor's own machines", () => {
  it("are the 34 the partner portal lists, and nothing else", () => {
    expect(Object.keys(OWN_MACHINES).sort()).toEqual(PORTAL.map(([code]) => code).sort());
  });

  it.each(PORTAL)("%s is a %s Pack at $%i", (code, category, price) => {
    expect(categoryOf(code).id).toBe(category);
    expect(OWN_MACHINES[code]).toMatch(new RegExp(`^bf_[a-z]+${price}$`));
  });

  it("wears the app's name for its type and price: the $25 Pokémon Pack is the Meadow", () => {
    expect(packName({ code: "yu07w_vortex_25", category: categoryOf("yu07w_vortex_25"), price: 25 })).toBe(
      "Pokémon Meadow",
    );
    expect(packName({ code: "yu07w_crest_25", category: categoryOf("yu07w_crest_25"), price: 25 })).toBe(
      "Basketball Tip-Off",
    );
  });

  it("gives every machine a name of its own", () => {
    const seen = new Map<string, string>();
    for (const [code, , price] of PORTAL) {
      const name = packName({ code, category: categoryOf(code), price });
      expect(name, code).not.toMatch(/ Pack$/);
      expect(seen.get(name), `${code} and ${seen.get(name)} are both "${name}"`).toBeUndefined();
      seen.set(name, code);
    }
  });

  it("gives every machine the art for its type and price", () => {
    for (const [code, category, price] of PORTAL) {
      const { art } = pouchFace({ price, category: categoryOf(code).label });
      expect(art, code).toBe(`/packs/token/${category}-${price}.webp`);
      expect(existsSync(join(__dirname, "..", "public", art)), art).toBe(true);
    }
  });
});
