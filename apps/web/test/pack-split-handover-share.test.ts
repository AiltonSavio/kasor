import { describe, expect, it } from "vitest";
import verdicts from "../src/server/pack-core.json";
import { type CheckedInVerdicts, splitHandoverShare } from "../src/server/packCoreVerdicts";
import { MIN_HANDOVER_SHARE } from "../src/server/packSplit/open";

const table = verdicts as CheckedInVerdicts;
const opens = (code: string) => (splitHandoverShare("devnet", code) ?? 0) >= MIN_HANDOVER_SHARE;

describe("which devnet packs a split can open on", () => {
  it("opens on eight of the nine packs the Core rule shut: their pulls are pNFTs a split now hands over", () => {
    const eight = [
      "pokemon_50",
      "eipokemon_50",
      "eipokemon_1000",
      "eipokemon_2500",
      "eionepiece_250",
      "eionepiece_1000",
      "eionepiece_2500",
      "eibaseball_50",
    ];
    for (const code of eight) {
      expect(table.devnet[code].core.share ?? 0, code).toBeLessThan(MIN_HANDOVER_SHARE);
      expect(opens(code), code).toBe(true);
    }
  });

  it("stays shut only where a pull no split instruction moves was seen: a compressed NFT", () => {
    const shut = Object.keys(table.devnet).filter((code) => !opens(code));
    expect(shut.sort()).toEqual(["eipokemon_250", "onepiece_250"]);
    for (const code of shut) expect(table.devnet[code].pnft.unsupportedObserved, code).toBe(true);
  });
});

describe("the share a split's gate reads", () => {
  const verdict = (share: number) => ({ shown: true, share, method: "pulls" as const });
  const table = {
    devnet: {
      read_today: { date: "2026-12-05", core: verdict(0.9), pnft: verdict(0.96), split: verdict(1) },
      read_before: {
        date: "2026-11-26",
        core: verdict(0.9),
        pnft: { shown: true, method: "odds" as const, unsupportedObserved: true as const },
      },
    },
    mainnet: {},
  } satisfies CheckedInVerdicts;

  it("counts compressed pulls as handed over, and falls back to the Core and pNFT verdict where none was read", () => {
    expect(splitHandoverShare("devnet", "read_today", table)).toBe(1);
    expect(splitHandoverShare("devnet", "read_before", table)).toBeUndefined();
    expect(splitHandoverShare("devnet", "never_read", table)).toBeUndefined();
  });
});
