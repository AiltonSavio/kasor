import { existsSync } from "node:fs";
import { join } from "node:path";
import sharp from "sharp";
import { describe, expect, it } from "vitest";
import { PACK_SCENES, packArtFor, SCENE_CATEGORIES } from "../src/lib/packArt";
import { MIXED_NAMES, PACK_NAMES } from "../src/lib/packNames";
import { CATEGORIES, listableMachines, MIXED, type Pack } from "../src/lib/packs";
import { POUCH_PRICES } from "../src/lib/pouches";
import { checkedInFranchise } from "../src/server/packCoreVerdicts";
import devnet from "./fixtures/machines-devnet-2026-11-30.json";
import mainnet from "./fixtures/machines-mainnet-2026-11-30.json";

const labelOf = (id: string) => [...CATEGORIES, MIXED].find((c) => c.id === id)?.label;

/** Every pack Kasor can list on each network, from the machine lists ticket 71's test reads. */
const LISTED = {
  devnet: listableMachines(devnet, "devnet", (code) => checkedInFranchise("devnet", code)),
  mainnet: listableMachines(mainnet, "mainnet", (code) => checkedInFranchise("mainnet", code)),
};

/** Every listed pack, on either network: each has a scene of its own (tickets 73, 74 and 75). */
const LISTED_PACKS = [...LISTED.devnet, ...LISTED.mainnet];

/** The category of every listed pack, Watch and Gem Mint included, though they show their scenes by name only. */
const LISTED_CATEGORIES = [...new Set(LISTED_PACKS.map((p) => p.category.id))];

/** Every Pokémon price Kasor can list on devnet or mainnet (ticket 70). */
const POKEMON_PRICES = [
  ...new Set(LISTED_PACKS.filter((p) => p.category.id === "pokemon").map((p) => p.price)),
].sort((a, b) => a - b);

const artOf = (p: Pack) => packArtFor({ name: p.name, price: p.price, category: p.category.label });

/** The pouch's own foil above the oval, where the bake prints nothing: tells one pouch from another. */
const foilOf = async (file: string): Promise<number[]> => [
  ...(await sharp(file)
    .extract({ left: 290, top: 240, width: 20, height: 20 })
    .resize(1, 1)
    .removeAlpha()
    .raw()
    .toBuffer()),
];

/** The oval the scene is printed into, in the 600 x 1000 pouch: the geometry of `design/round-29-illustrated-ovals/bake.sh`. */
const OVAL = { cx: 300, cy: 510, rx: 223, ry: 102.5 };
/** How far out from the centre the samples go (in squared oval radii), so the guilloche frame stays out of them. */
const INSIDE_FRAME = 0.85;

/**
 * The grey levels inside a pouch's oval. The bake prints the art so it reads as a positive in every ink, so one scene in two
 * pouches correlates at 0.95 or more and two different scenes at about 0.1.
 */
const ovalOf = async (file: string): Promise<number[]> => {
  const box = {
    left: Math.floor(OVAL.cx - OVAL.rx),
    top: Math.floor(OVAL.cy - OVAL.ry),
    width: Math.ceil(2 * OVAL.rx),
    height: Math.ceil(2 * OVAL.ry),
  };
  const grey = await sharp(file).extract(box).greyscale().raw().toBuffer();
  const values: number[] = [];
  for (let y = 0; y < box.height; y++) {
    for (let x = 0; x < box.width; x++) {
      const dx = (box.left + x - OVAL.cx) / OVAL.rx;
      const dy = (box.top + y - OVAL.cy) / OVAL.ry;
      if (dx * dx + dy * dy < INSIDE_FRAME) values.push(grey[y * box.width + x] ?? 0);
    }
  }
  return values;
};

const correlation = (a: number[], b: number[]): number => {
  expect(a.length).toBe(b.length);
  const mean = (v: number[]) => v.reduce((s, x) => s + x, 0) / v.length;
  const [ma, mb] = [mean(a), mean(b)];
  let ab = 0;
  let aa = 0;
  let bb = 0;
  a.forEach((x, i) => {
    const [da, db] = [x - ma, (b[i] ?? 0) - mb];
    ab += da * db;
    aa += da * da;
    bb += db * db;
  });
  return ab / Math.sqrt(aa * bb);
};

describe("the engraved scenes in the oval (round 29)", () => {
  it("have a pouch for every scene category at every price with art", () => {
    for (const id of SCENE_CATEGORIES) {
      expect(labelOf(id), id).toBeDefined();
      for (const price of POUCH_PRICES) {
        const src = packArtFor({ price, category: labelOf(id) });
        expect(src).toBe(`/packs/scene/${id}-${price}.webp`);
        expect(existsSync(join(__dirname, "..", "public", src)), src).toBe(true);
      }
    }
  });

  it("wear the pouch of the nearest price at or below, like every pack", () => {
    expect(packArtFor({ price: 4000, category: "One Piece" })).toBe("/packs/scene/onepiece-2500.webp");
    expect(packArtFor({ price: 150, category: "Pokémon" })).toBe("/packs/scene/pokemon-100.webp");
    expect(packArtFor({ price: 10, category: "Baseball" })).toBe("/packs/scene/baseball-25.webp");
  });

  it("give each Pokémon price Kasor lists its own scene, not one scene in two pouches", async () => {
    expect(POKEMON_PRICES).toEqual(expect.arrayContaining([25, 50, 100, 250, 500, 1000, 2500, 5000]));
    const files = POKEMON_PRICES.map((price) => packArtFor({ price, category: "Pokémon" }));
    expect(files).toEqual(POKEMON_PRICES.map((price) => `/packs/scene/pokemon-${price}.webp`));
    const ovals = await Promise.all(files.map((src) => ovalOf(join(__dirname, "..", "public", src))));
    for (let i = 0; i < files.length; i++) {
      for (let j = i + 1; j < files.length; j++) {
        expect(correlation(ovals[i] ?? [], ovals[j] ?? []), `${files[i]} and ${files[j]}`).toBeLessThan(0.5);
      }
    }
  });

  it("print every scene in the pouch whose ink the pack's lettering uses", async () => {
    const foil = (src: string) => foilOf(join(__dirname, "..", "public", src));
    const pouches = new Map(
      await Promise.all(
        POUCH_PRICES.map(async (price) => [price, await foil(packArtFor({ price }))] as const),
      ),
    );
    const scenes = await Promise.all(
      SCENE_CATEGORIES.flatMap((id) =>
        POUCH_PRICES.map(async (price) => ({
          id,
          price,
          scene: await foil(packArtFor({ price, category: labelOf(id) })),
        })),
      ),
    );
    for (const { id, price, scene } of scenes) {
      const pouch = pouches.get(price) ?? [];
      scene.forEach((channel, i) => {
        expect(
          Math.abs(channel - (pouch[i] ?? 0)),
          `${id} $${price}: ${scene} against ${pouch}`,
        ).toBeLessThan(8);
      });
    }
  });

  it("leave a category without a scene, or no category, on the pouch's own engraving", () => {
    const bare = CATEGORIES.find((c) => !SCENE_CATEGORIES.includes(c.id));
    expect(bare, "a category without a scene").toBeDefined();
    expect(packArtFor({ price: 50, category: bare?.label })).toBe("/packs/pack-50.webp");
    expect(packArtFor({ price: 50 })).toBe("/packs/pack-50.webp");
  });
});

describe("a scene for every listed pack (tickets 73, 74 and 75)", () => {
  it("shows every pack listed on either network a scene, none the pouch's own engraving", () => {
    for (const p of LISTED_PACKS) expect(artOf(p), `${p.code} (${p.name})`).toMatch(/^\/packs\/scene\//);
  });

  it.each(Object.entries(LISTED))("gives no two packs %s lists the same scene", (_network, list) => {
    const seen = new Map<string, string>();
    for (const p of list) {
      const src = artOf(p);
      expect(existsSync(join(__dirname, "..", "public", src)), `${p.code}: ${src}`).toBe(true);
      expect(seen.get(src), `${p.code} and ${seen.get(src)} both wear ${src}`).toBeUndefined();
      seen.set(src, p.code);
    }
  });

  it("gives every listed pack the scene its name names, and names only packs that exist", () => {
    const names = new Set([...Object.values(PACK_NAMES), ...Object.values(MIXED_NAMES)]);
    for (const name of Object.keys(PACK_SCENES)) expect(names.has(name), name).toBe(true);
    for (const p of LISTED_PACKS) expect(PACK_SCENES[p.name], `${p.code} (${p.name})`).toBeDefined();
  });

  it("gives two packs with one name on different networks one scene", () => {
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

  it("keeps the category's scene at the nearest price for a pack the name table does not know", () => {
    expect(packArtFor({ name: "One Piece Pack", price: 4000, category: "One Piece" })).toBe(
      "/packs/scene/onepiece-2500.webp",
    );
    expect(packArtFor({ name: "Riftbound Pack", price: 150, category: "Riftbound" })).toBe(
      "/packs/scene/riftbound-100.webp",
    );
    expect(packArtFor({ name: "Soccer Pack", price: 75, category: "Soccer" })).toBe(
      "/packs/scene/soccer-75.webp",
    );
    expect(packArtFor({ name: "Sports Pack", price: 2500, category: "Sports" })).toBe(
      "/packs/scene/sports-2500.webp",
    );
    expect(packArtFor({ name: "Lorcana Pack", price: 500, category: "Lorcana" })).toBe(
      "/packs/scene/lorcana-500.webp",
    );
    expect(packArtFor({ name: "Dragon Ball Pack", price: 25, category: "Dragon Ball" })).toBe(
      "/packs/scene/dragonball-25.webp",
    );
    expect(packArtFor({ name: "Anime Pack", price: 150, category: "Anime" })).toBe(
      "/packs/scene/anime-100.webp",
    );
  });

  it.each(LISTED_CATEGORIES)(
    "prints each %s pack a different picture, not one scene in two pouches",
    async (id) => {
      const packs = LISTED_PACKS.filter((p) => p.category.id === id);
      const files = [...new Set(packs.map(artOf))];
      expect(files.length, `${id}: one scene per pack name`).toBe(new Set(packs.map((p) => p.name)).size);
      const ovals = await Promise.all(files.map((src) => ovalOf(join(__dirname, "..", "public", src))));
      for (let i = 0; i < files.length; i++) {
        for (let j = i + 1; j < files.length; j++) {
          expect(correlation(ovals[i] ?? [], ovals[j] ?? []), `${files[i]} and ${files[j]}`).toBeLessThan(
            0.5,
          );
        }
      }
    },
  );

  it("prints every listed pack's scene in the pouch whose ink its lettering uses", async () => {
    for (const p of LISTED_PACKS) {
      const scene = await foilOf(join(__dirname, "..", "public", artOf(p)));
      const pouch = await foilOf(join(__dirname, "..", "public", packArtFor({ price: p.price })));
      scene.forEach((channel, i) => {
        expect(
          Math.abs(channel - (pouch[i] ?? 0)),
          `${p.code} at ${p.price}: ${scene} against ${pouch}`,
        ).toBeLessThan(8);
      });
    }
  });
});
