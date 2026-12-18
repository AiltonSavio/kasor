import { expect, it } from "vitest";
import { pagePacks } from "@/lib/tokenPack/community";

const onSale = [{ code: "pokemon_50" }, { code: "onepiece_50" }, { code: "football_25" }];

it("sells the page's own Packs while any of them is on sale", () => {
  expect(pagePacks(onSale, { packs: ["onepiece_50", "pokemon_25"] })).toEqual([{ code: "onepiece_50" }]);
  expect(pagePacks(onSale, { packs: ["football_25", "pokemon_50"], arranged: true })).toEqual([
    { code: "football_25" },
    { code: "pokemon_50" },
  ]);
});

it("sells every Pack on sale once none of the page's own Packs is", () => {
  expect(pagePacks(onSale, { packs: ["pokemon_25"] })).toEqual(onSale);
  expect(pagePacks(onSale, { packs: ["pokemon_25"], arranged: true })).toEqual(onSale);
  expect(pagePacks([], { packs: ["pokemon_25"] })).toEqual([]);
});
