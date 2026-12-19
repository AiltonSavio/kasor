import { expect, it } from "vitest";
import { fixtureStandsFor } from "@/app/dev/devScreens";
import { SHELF_WORLDS, type ShelfWorld, shelfAnswer } from "@/app/dev/screens/[name]/shelf-answers";
import { tabOf } from "@/lib/navigation";
import { ripAction } from "@/lib/ripAction";
import { type Draft, pagePacks } from "@/lib/tokenPack/community";
import { screens } from "../ui-baseline.json";

// The shelf fixtures' data, read through the rules the token page itself runs, so each screen shows its state.
const world = (name: keyof typeof SHELF_WORLDS): ShelfWorld => SHELF_WORLDS[name];
const shelfOf = (w: ShelfWorld) => {
  const answer = shelfAnswer(w, "/api/checkout/pages?mint=fixture", undefined);
  if (!answer || answer === "pending") throw new Error("The page is not answered");
  return pagePacks(w.catalogue, (answer.json as { draft: Draft }).draft);
};

it.each(["token-shelf-gallery-short", "token-shelf-compare-short"] as const)(
  "%s: Ben's USDC is short of the 250 dollar Pack and rips every cheaper one",
  (name) => {
    const w = world(name);
    const labels = shelfOf(w).map((pack) => [
      pack.price,
      ripAction({
        price: pack.price,
        hasWallet: true,
        balance: w.usdc,
        leaving: false,
        starterOnItsWay: false,
        swaps: false,
      }).label,
    ]);
    expect(labels).toContainEqual([250, "Need $156.95 more"]);
    const cheaper = labels.filter(([price]) => price !== 250);
    expect(cheaper.length).toBeGreaterThan(1);
    for (const [price, label] of cheaper) expect(label).toBe(`Rip · $${price}`);
  },
);

it("holds every read of the chain back", () => {
  const w = world("token-shelf-gallery-short");
  const rpc = JSON.stringify({ jsonrpc: "2.0", id: 1, method: "getAccountInfo", params: [] });
  expect(shelfAnswer(w, "https://rpc.fixture/", rpc)).toBe("pending");
  expect(shelfAnswer(w, "/api/coins/trending", undefined)).toBeUndefined();
});

it("baselines each shelf screen on a token's page", () => {
  for (const name of Object.keys(SHELF_WORLDS)) {
    const entry = screens.find((s) => s.name === name);
    expect(entry, name).toBeDefined();
    const url = new URL(entry?.path ?? "", "http://fixture");
    expect(url.pathname).toBe(`/dev/screens/${name}`);
    expect(url.search).toBe("");
    expect(tabOf(fixtureStandsFor(url.pathname) ?? "")).toBe("packs");
  }
});
