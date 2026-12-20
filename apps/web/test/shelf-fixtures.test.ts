import { expect, it } from "vitest";
import { BEN } from "@/app/dev/creator-fixtures";
import { fixtureStandsFor } from "@/app/dev/devScreens";
import {
  GONE,
  SHELF_SESSION,
  SHELF_WORLDS,
  type ShelfWorld,
  shelfAnswer,
} from "@/app/dev/screens/[name]/shelf-answers";
import { shelfStep } from "@/lib/checkoutRun/shelfStep";
import { tabOf } from "@/lib/navigation";
import { stuckNotice } from "@/lib/purchaseWords";
import { ripAction } from "@/lib/ripAction";
import { type Draft, pagePacks } from "@/lib/tokenPack/community";
import { screens } from "../ui-baseline.json";

// The shelf fixtures' data, read through the rules the token page itself runs, so each screen shows its state.
const NOW = Date.parse("2026-11-27T12:00:00Z");
const world = (name: keyof typeof SHELF_WORLDS): ShelfWorld => SHELF_WORLDS[name];
const sessionOf = (w: ShelfWorld) => {
  if (!w.session) throw new Error("This screen holds no checkout");
  return w.session(NOW);
};
const step = (w: ShelfWorld) =>
  shelfStep({
    session: sessionOf(w),
    refused: false,
    heldElsewhere: false,
    holdsSecret: false,
    wallet: BEN,
    ripping: false,
    tried: false,
  });
const shelfOf = (w: ShelfWorld) => {
  const answer = shelfAnswer(w, "/api/checkout/pages?mint=fixture", undefined, NOW);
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
    expect(w.session).toBeUndefined();
  },
);

it.each(["token-shelf-gallery-check", "token-shelf-default-check"] as const)(
  "%s: a paid 25 dollar Pack the shelf waits on, then outwaits until Check Pack shows",
  (name) => {
    const w = world(name);
    const session = sessionOf(w);
    expect(session).toMatchObject({ state: "paid", pack: { price: "25000000" } });
    expect(session.stuck).toBeUndefined();
    expect(step(w)).toBe("wait");
    expect(w.outwaits).toBe(true);
  },
);

it("token-shelf-gallery-check: the paid Pack has left the catalogue and the page", () => {
  const w = world("token-shelf-gallery-check");
  expect(sessionOf(w).pack?.code).toBe(GONE);
  expect(w.catalogue.some((pack) => pack.code === GONE)).toBe(false);
  expect(shelfOf(w).some((pack) => pack.code === GONE)).toBe(false);
});

it("token-shelf-compare-not-opened: a Pack that could not open stays, with when its money comes back", () => {
  const w = world("token-shelf-compare-not-opened");
  const session = sessionOf(w);
  expect(session.stuck?.kind).toBe("not-opened");
  expect(step(w)).toBe("stay");
  if (!session.stuck) throw new Error("unreachable");
  const notice = stuckNotice(session.stuck, session.pack?.signature ?? undefined, NOW, "UTC");
  expect(notice.text).toMatch(/could not be opened in time\. Your payment comes back automatically by about/);
  expect(notice.signature).toBe(session.pack?.signature);
});

it("token-shelf-default-refunded: the shelf lets a refunded checkout go and keeps its refund for Ben", () => {
  const w = world("token-shelf-default-refunded");
  const session = sessionOf(w);
  expect(step(w)).toBe("drop");
  expect(session.wallet).toBe(BEN);
  if (!session.stuck) throw new Error("unreachable");
  const notice = stuckNotice(session.stuck, session.pack?.signature ?? undefined, NOW);
  expect(notice.text).toBe("The vault refunded this pack.");
  expect(notice.signature).toBeTruthy();
  expect(notice.signature).not.toBe(session.pack?.signature);
});

it("answers the screen's checkout and holds every read of the chain back", () => {
  const w = world("token-shelf-default-check");
  expect(shelfAnswer(w, `/api/checkout/sessions/${SHELF_SESSION}`, undefined, NOW)).toEqual({
    json: { session: sessionOf(w) },
  });
  const rpc = JSON.stringify({ jsonrpc: "2.0", id: 1, method: "getAccountInfo", params: [] });
  expect(shelfAnswer(w, "https://rpc.fixture/", rpc, NOW)).toBe("pending");
  expect(shelfAnswer(w, "/api/coins/trending", undefined, NOW)).toBeUndefined();
});

it("baselines each shelf screen on a token's page, with its checkout in the address", () => {
  for (const [name, w] of Object.entries(SHELF_WORLDS) as [string, ShelfWorld][]) {
    const entry = screens.find((s) => s.name === name);
    expect(entry, name).toBeDefined();
    const url = new URL(entry?.path ?? "", "http://fixture");
    expect(url.pathname).toBe(`/dev/screens/${name}`);
    expect(url.searchParams.get("session")).toBe(w.session ? SHELF_SESSION : null);
    expect(tabOf(fixtureStandsFor(url.pathname) ?? "")).toBe("tokens");
  }
});
