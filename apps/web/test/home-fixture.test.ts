// Ticket 122: the first screen's fixture answers every request the screen makes from fixed data, so its screenshots read
// nothing live; the markets are loaded, still loading or none.
import { describe, expect, it } from "vitest";
import { type HomeFixture, homeFixtureAnswer } from "../src/lib/homeFixture";
import type { QuestionPrices } from "../src/lib/packSplit/types";
import type { Pack } from "../src/lib/packs";
import type { Market } from "../src/lib/pm/market";

const pack = { code: "onepiece_50", name: "One Piece Pack" } as Pack;
const market = { market: "m1", title: "More than 300 packs today?" } as Market;
const card = { address: "A1", name: "2023 #119 Monkey D. Luffy PSA 10", insuredValue: 4899.82, tier: "epic" };
const pull = { ...card, at: "2026-11-27T11:56:00.000Z" };
const question: QuestionPrices = { id: "beat-the-pack", title: "Worth $50 or more?", answers: [] };

const fixture = (markets: HomeFixture["markets"]): HomeFixture => ({
  packs: [pack],
  contents: {
    onepiece_50: {
      cards: { items: [card], nextCursor: "next" },
      pulls: { items: [pull] },
      splitPrices: { questions: [question] },
    },
  },
  markets,
});
const loaded = fixture({ state: "loaded", list: [market] });

describe("the first screen's fixture", () => {
  it("answers the pack list, and the chosen pack's cards, pulls and split questions as recorded", () => {
    expect(homeFixtureAnswer("/api/packs", loaded)).toEqual({ json: { packs: [pack] } });
    expect(homeFixtureAnswer("/api/packs/onepiece_50?view=cards", loaded)).toEqual({
      json: { items: [card], nextCursor: "next" },
    });
    expect(homeFixtureAnswer("http://localhost:3111/api/packs/onepiece_50?view=pulls", loaded)).toEqual({
      json: { items: [pull] },
    });
    expect(homeFixtureAnswer("/api/split/prices?machine=onepiece_50", loaded)).toEqual({
      json: { questions: [question] },
    });
    expect(homeFixtureAnswer("/api/split/list?machine=onepiece_50", loaded)).toEqual({
      json: { splits: [] },
    });
  });

  it("answers a pack it has nothing recorded for with empty lists, never a live read", () => {
    expect(homeFixtureAnswer("/api/packs/pokemon_25?view=cards", loaded)).toEqual({ json: { items: [] } });
    expect(homeFixtureAnswer("/api/split/prices?machine=pokemon_25", loaded)).toEqual({
      json: { questions: [] },
    });
  });

  it("answers the markets loaded, holds them while loading, and has none open", () => {
    expect(homeFixtureAnswer("/api/pm/markets", loaded)).toEqual({ json: { markets: [market] } });
    expect(homeFixtureAnswer("/api/pm/markets", fixture({ state: "loading" }))).toBe("pending");
    expect(homeFixtureAnswer("/api/pm/markets", fixture({ state: "none" }))).toEqual({
      json: { markets: [] },
    });
  });

  it("answers the markets read failing as the server does", () => {
    expect(homeFixtureAnswer("/api/pm/markets", fixture({ state: "error" }))).toEqual({
      json: { error: "unavailable" },
      status: 503,
    });
  });

  it("gives a wallet no purchases, no USDC, no SOL and nothing to collect", () => {
    expect(homeFixtureAnswer("/api/purchases?wallet=W1&network=devnet", loaded)).toEqual({
      json: { network: "devnet", wallet: "W1", seq: 0, purchases: [] },
    });
    const rpc = (method: string) =>
      homeFixtureAnswer(
        "https://api.devnet.solana.com",
        loaded,
        JSON.stringify({ jsonrpc: "2.0", id: 7, method }),
      );
    expect(rpc("getBalance")).toEqual({
      json: { jsonrpc: "2.0", id: 7, result: { context: { slot: 1 }, value: 0 } },
    });
    expect(rpc("getAccountInfo")).toEqual({
      json: { jsonrpc: "2.0", id: 7, result: { context: { slot: 1 }, value: null } },
    });
    expect(rpc("sendTransaction")).toBeUndefined();
  });

  it("leaves the app's own files and pages to the server", () => {
    expect(homeFixtureAnswer("/_next/static/chunks/app.js", loaded)).toBeUndefined();
    expect(homeFixtureAnswer("/packs/onepiece_50?_rsc=1", loaded)).toBeUndefined();
  });
});
