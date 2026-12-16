import { describe, expect, it } from "vitest";
import { rippedFrom } from "../src/lib/packSelection";
import { candidates, parseMachines } from "../src/lib/packs";
import machines from "./fixtures/pack-core-machines-devnet.json";

const all = candidates(parseMachines(machines));

describe("where a pull sits uses the ripped machine's own ranges (defect 4)", () => {
  it("the exact machine, not another $25 Pokémon pack", () => {
    const ei = rippedFrom(all, "eipokemon_25");
    const cc = rippedFrom(all, "pokemon_25");
    expect(ei?.tiers.find((t) => t.key === "common")).toMatchObject({ from: 12.5, to: 25 });
    expect(cc?.tiers.find((t) => t.key === "common")).toMatchObject({ from: 13, to: 30 });
    expect(rippedFrom(all, undefined)).toBeUndefined();
  });
});
