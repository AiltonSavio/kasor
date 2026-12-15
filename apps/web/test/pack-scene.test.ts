import { existsSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { CATEGORIES, listableMachines, MIXED, type Pack } from "../src/lib/packs";
import { pouchPriceFor } from "../src/lib/pouches";
import { pouchFace, SCENE_CATEGORIES } from "../src/lib/pouchFace";
import { checkedInStock } from "../src/server/packSplit/packStock";
import devnet from "./fixtures/machines-devnet-2026-11-30.json";
import mainnet from "./fixtures/machines-mainnet-2026-11-30.json";

const LISTED = {
  devnet: listableMachines(devnet, "devnet", (code) => checkedInStock("devnet", code)),
  mainnet: listableMachines(mainnet, "mainnet", (code) => checkedInStock("mainnet", code)),
};

const LISTED_PACKS = [...LISTED.devnet, ...LISTED.mainnet];

const artOf = (p: Pack) => pouchFace({ price: p.price, category: p.category.label }).art;
describe("Pouches across the catalogue", () => {
  it("gives every listed Pack the art for its type and price", () => {
    for (const pack of LISTED_PACKS) {
      const type = SCENE_CATEGORIES.includes(pack.category.id) ? pack.category.id : MIXED.id;
      const src = artOf(pack);
      expect(src, pack.code).toBe(`/packs/token/${type}-${pouchPriceFor(pack.price)}.webp`);
      expect(existsSync(join(__dirname, "..", "public", src)), src).toBe(true);
    }
  });
  it("uses Mixed art for a type without art and keeps its label", () => {
    const bare = CATEGORIES.find((c) => !SCENE_CATEGORIES.includes(c.id));
    expect(bare).toBeDefined();
    const face = pouchFace({ price: 50, category: bare?.label });
    expect(face.art).toBe("/packs/token/mixed-50.webp");
    expect(face.plate.text).toBe(bare?.label.toUpperCase());
  });
  it("gives two packs of one type and price the same Pouch across networks", () => {
    const pack = (list: Pack[], code: string): Pack => {
      const found = list.find((p) => p.code === code);
      if (!found) throw new Error(`${code} is not in the saved machine list`);
      return found;
    };
    expect(artOf(pack(LISTED.devnet, "eipokemon_100"))).toBe(artOf(pack(LISTED.mainnet, "pokemon_100")));
    expect(artOf(pack(LISTED.devnet, "eiriftbound_50"))).toBe(artOf(pack(LISTED.mainnet, "riftbound_50")));
    expect(artOf(pack(LISTED.devnet, "eibaseball_250"))).toBe(artOf(pack(LISTED.mainnet, "baseball_250")));
    expect(artOf(pack(LISTED.devnet, "eilorcana_50"))).toBe(artOf(pack(LISTED.mainnet, "lorcana_50")));
    expect(artOf(pack(LISTED.devnet, "eidragonball_250"))).toBe(
      artOf(pack(LISTED.mainnet, "dragonball_250")),
    );
  });

  it("keeps the Pack type at the nearest price below", () => {
    expect(pouchFace({ price: 4000, category: "One Piece" }).art).toBe("/packs/token/onepiece-2500.webp");
    expect(pouchFace({ price: 150, category: "Riftbound" }).art).toBe("/packs/token/riftbound-100.webp");
    expect(pouchFace({ price: 75, category: "Soccer" }).art).toBe("/packs/token/soccer-75.webp");
    expect(pouchFace({ price: 2500, category: "Sports" }).art).toBe("/packs/token/sports-2500.webp");
    expect(pouchFace({ price: 500, category: "Lorcana" }).art).toBe("/packs/token/lorcana-500.webp");
    expect(pouchFace({ price: 25, category: "Dragon Ball" }).art).toBe("/packs/token/dragonball-25.webp");
    expect(pouchFace({ price: 150, category: "Anime" }).art).toBe("/packs/token/anime-100.webp");
  });
});
