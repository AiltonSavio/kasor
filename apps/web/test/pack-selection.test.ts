// Phone test 2026-11-26, defect 2: the Player chose the second $25 Pokémon pack (eipokemon_25, Common $12.50 to $25) and
// pokemon_25 was ripped. The main page remembered the chosen pack as a position in a list that can be replaced underneath it
// (a reload of the list, a pack dropping out after a rip found it empty): the same number then names another pack. It remembers
// the machine code instead.
import { describe, expect, it } from "vitest";
import { chosenPack, firstChoice, rippedFrom } from "../src/lib/packSelection";
import { candidates, parseMachines } from "../src/lib/packs";
import machines from "./fixtures/pack-core-machines-devnet.json";

const all = candidates(parseMachines(machines));
const pokemon = all.filter((p) => p.category.id === "pokemon");

describe("the chosen pack is a machine code, never a position", () => {
  it("names the same machine after the list changes under it", () => {
    const code = pokemon[1]?.code as string;
    // the first pack drops out (a rip found it empty): position 1 now holds another machine, the choice does not move
    const after = pokemon.slice(1);
    expect(chosenPack(after, code)?.code).toBe(code);
    expect(after[1]?.code).not.toBe(code);
  });

  it("falls back to the pack that took its place when the chosen machine has gone, and to the first with no choice", () => {
    const code = pokemon[1]?.code as string;
    const without = pokemon.filter((p) => p.code !== code);
    expect(chosenPack(without, code, 1)?.code).toBe(without[1]?.code);
    expect(chosenPack(pokemon, undefined)?.code).toBe(pokemon[0]?.code);
    expect(chosenPack([], "x")).toBeUndefined();
  });
});

describe("where a pull sits uses the ripped machine's own ranges (defect 4)", () => {
  it("the exact machine, not another $25 Pokémon pack", () => {
    const ei = rippedFrom(all, "eipokemon_25");
    const cc = rippedFrom(all, "pokemon_25");
    expect(ei?.tiers.find((t) => t.key === "common")).toMatchObject({ from: 12.5, to: 25 });
    expect(cc?.tiers.find((t) => t.key === "common")).toMatchObject({ from: 13, to: 30 });
    expect(rippedFrom(all, undefined)).toBeUndefined();
  });
});

// Ticket 59: the server and the browser's first render pick the same pack from the same inputs (the list, the chip in the
// address, the last-pack cookie), so the first HTML is the pack the Player keeps seeing.
describe("the first screen's pack", () => {
  it("is the last pack when the chip shows it", () => {
    const last = pokemon[1]?.code as string;
    expect(firstChoice(all, "all", last)).toEqual({ chip: "all", selected: last });
    expect(firstChoice(all, "pokemon", last)).toEqual({ chip: "pokemon", selected: last });
  });

  it("is the chip's first pack when the last pack is in another chip, or there is none", () => {
    const onepiece = all.find((p) => p.category.chip === "onepiece")?.code as string;
    expect(firstChoice(all, "pokemon", onepiece)).toEqual({ chip: "pokemon", selected: undefined });
    expect(firstChoice(all, "pokemon", undefined)).toEqual({ chip: "pokemon", selected: undefined });
    expect(chosenPack(pokemon, undefined)?.code).toBe(pokemon[0]?.code);
  });

  it("reads the chip as the address gives it: an unknown chip is All", () => {
    expect(firstChoice(all, "nonsense", undefined).chip).toBe("all");
    expect(firstChoice(all, undefined, undefined).chip).toBe("all");
  });
});
