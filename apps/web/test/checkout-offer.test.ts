import { describe, expect, it } from "vitest";
import { checkoutError, offeredPacks, PACKS_UNREAD, packListShown } from "@/lib/checkout/offer";
import type { Pack } from "@/lib/packs";
import homePacks from "./fixtures/home/packs.json";

const packs = homePacks.packs as Pack[];
const meadow = packs.find((p) => p.code === "pokemon_25") as Pack;

describe("the packs an app offers in the window", () => {
  it("prices each pack to the unit its payment is made for, cents included", () => {
    const offers = offeredPacks(["pokemon_25", "odd"], [meadow, { ...meadow, code: "odd", price: 24.99 }]);
    expect(offers.map((o) => o.cost)).toEqual([25_000_000n, 24_990_000n]);
  });

  it("keeps the app's order and leaves out a pack that is not on sale now", () => {
    const fifty = { ...meadow, code: "pokemon_50", price: 50 };
    expect(
      offeredPacks(["pokemon_50", "gone_25", "pokemon_25"], [meadow, fifty]).map((o) => o.pack.code),
    ).toEqual(["pokemon_50", "pokemon_25"]);
  });
});

describe("the pack list while it is read", () => {
  it("claims no pack is on sale only once the list says so: before, the window waits; a failed read says so", () => {
    expect(packListShown(undefined, false)).toEqual({ kind: "reading" });
    expect(packListShown(undefined, true)).toEqual({ kind: "failed", error: PACKS_UNREAD });
    expect(packListShown([], false)).toEqual({ kind: "read", packs: [] });
    expect(packListShown([meadow], true)).toEqual({ kind: "read", packs: [meadow] });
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
