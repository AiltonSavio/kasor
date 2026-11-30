// Ticket 71: every pack has a name of its own (Ailton picked scheme A, the scene in its oval, on 2026-11-30).
import { describe, expect, it } from "vitest";
import type { Network } from "@/lib/config";
import { refusalMessage } from "@/lib/flow";
import { listableMachines, parseMachines } from "@/lib/packs";
import { checkedInFranchise } from "@/server/packCoreVerdicts";
import devnet from "./fixtures/machines-devnet-2026-11-30.json";
import mainnet from "./fixtures/machines-mainnet-2026-11-30.json";

/** Every machine the network could list, before the probes narrow it: the widest set whose names must not repeat. */
const listable = (network: Network, body: unknown) =>
  listableMachines(body, network, (code) => checkedInFranchise(network, code));

describe.each([
  ["devnet", devnet],
  ["mainnet", mainnet],
] as const)("the packs %s can list", (network, body) => {
  const list = listable(network, body);

  it("has no two packs with one name", () => {
    expect(list.length).toBeGreaterThan(30);
    const seen = new Map<string, string>();
    for (const p of list) {
      expect(seen.get(p.name), `${p.code} and ${seen.get(p.name)} are both "${p.name}"`).toBeUndefined();
      seen.set(p.name, p.code);
    }
  });

  it("names no pack with Collector Crypt's own machine name", () => {
    for (const p of list)
      expect(p.name).not.toMatch(/gacha|starter|elite|bronze|legendary|grail|mythic|celestial/i);
  });
});

describe("a pack is named for the scene in its oval", () => {
  const dev = listable("devnet", devnet);
  const main = listable("mainnet", mainnet);
  const nameOf = (list: typeof dev, code: string) => list.find((p) => p.code === code)?.name;

  it("each Pokémon price has its own scene's name", () => {
    expect(
      ["pokemon_25", "pokemon_50", "pokemon_100", "pokemon_250", "pokemon_1000"].map((c) => nameOf(main, c)),
    ).toEqual([
      "Pokémon Meadow",
      "Pokémon Storm Peak",
      "Pokémon Sea Arch",
      "Pokémon Glacier",
      "Pokémon Volcano",
    ]);
  });

  it("Collector Crypt's devnet machine and its partner's at one price have different names", () => {
    expect(nameOf(dev, "pokemon_25")).toBe("Pokémon Meadow");
    expect(nameOf(dev, "eipokemon_25")).toBe("Pokémon Riverbank");
    expect(nameOf(dev, "onepiece_50")).toBe("One Piece Fair Wind");
    expect(nameOf(dev, "eionepiece_50")).toBe("One Piece Trade Wind");
  });

  it("a pack that is mostly other franchises takes the Mixed name for its price", () => {
    // devnet's pokemon_1000 is 87% Pokémon in the checked-in sample, under the 90% a franchise name needs.
    expect(nameOf(dev, "pokemon_1000")).toBe("Mixed Hoard");
    expect(nameOf(main, "pokemon_1000")).toBe("Pokémon Volcano");
  });

  it("a category with no scene of its own uses the price's word", () => {
    expect(nameOf(main, "lorcana_50")).toBe("Lorcana Select");
    expect(nameOf(main, "dragonball_250")).toBe("Dragon Ball Prestige");
  });
});

describe("a machine the table does not know", () => {
  const machine = (code: string, name: string, price: number) => ({
    code,
    name,
    price,
    odds: { common: 0.75, uncommon: 0.2, rare: 0.04, epic: 0.01 },
    tierRanges: {
      common: { start: 1, end: 2 },
      uncommon: { start: 2, end: 3 },
      rare: { start: 3, end: 4 },
      epic: { start: 4, end: 5 },
    },
  });

  it("keeps its category's name", () => {
    const [known, unknown] = parseMachines({
      machines: [machine("pokemon_75", "Pokémon 75", 75), machine("zelda_50", "Zelda 50", 50)],
    });
    expect(known?.name).toBe("Pokémon Pack");
    expect(unknown?.name).toBe("Zelda Pack");
  });
});

describe("a pack named in a sentence", () => {
  it("reads as a pack", () => {
    expect(refusalMessage("empty", "Pokémon Meadow")).toBe("This Pokémon Meadow pack just sold out.");
    expect(refusalMessage("off", "Pokémon Meadow")).toBe("This Pokémon Meadow pack is paused for now.");
  });
});
