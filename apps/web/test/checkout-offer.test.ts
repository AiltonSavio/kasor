import { describe, expect, it } from "vitest";
import { checkoutError, offeredPacks } from "@/lib/checkout/offer";
import type { Pack } from "@/lib/packs";
import homePacks from "./fixtures/home/packs.json";

const packs = homePacks.packs as Pack[];
const meadow = packs.find((p) => p.code === "pokemon_25") as Pack;

describe("what the window shows for each pack an app offers", () => {
  it("shows the odds, the worst pull's buyback and the average buyback, worked out from the pack's tiers", () => {
    const [offer] = offeredPacks(["pokemon_25"], [meadow]);
    expect(offer).toMatchObject({
      code: "pokemon_25",
      price: 25,
      odds: [
        { tier: "Common", odds: "75%" },
        { tier: "Uncommon", odds: "20%" },
        { tier: "Rare", odds: "4%" },
        { tier: "Epic", odds: "1%" },
      ],
      // the lowest pull, $13, bought back at 85%
      worstBuyback: 11.05,
      // tier midpoints weighted by their odds ($31.35), bought back at 85%
      averageBuyback: 26.65,
      averageStated: false,
    });
  });

  it("takes the pack's stated expected value when it has one", () => {
    const [offer] = offeredPacks(["pokemon_25"], [{ ...meadow, ev: 30 }]);
    expect(offer).toMatchObject({ averageBuyback: 25.5, averageStated: true });
  });

  it("keeps the app's order and leaves out a pack that is not on sale now", () => {
    const fifty = { ...meadow, code: "pokemon_50", price: 50 };
    expect(offeredPacks(["pokemon_50", "gone_25", "pokemon_25"], [meadow, fifty]).map((o) => o.code)).toEqual(
      ["pokemon_50", "pokemon_25"],
    );
  });
});

describe("the window's words for a failure", () => {
  it("never name the partner who sells the packs", () => {
    for (const error of [
      new Error("Collector Crypt did not open the pack in time"),
      new Error("Collector Crypt's price for this Card has changed."),
    ])
      expect(checkoutError(error)).not.toMatch(/collector/i);
  });

  it("keep Kasor's own sentence when it names no one", () => {
    expect(checkoutError(new Error("Nothing was paid. Your pack was not bought."))).toBe(
      "Nothing was paid. Your pack was not bought.",
    );
  });
});
