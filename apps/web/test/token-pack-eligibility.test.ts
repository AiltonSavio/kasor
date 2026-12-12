import { describe, expect, it } from "vitest";
import type { Pack } from "@/lib/packs";
import { CATEGORIES } from "@/lib/packs";
import type { SafetyCheck } from "@/lib/tokenVerdict";
import type { StockValues } from "@/server/packSplit/pricing";
import {
  packEligibility,
  type RouteReach,
  saleSizes,
  TOKEN_PACK_LIMITS,
  type TokenFacts,
} from "@/server/tokenPack/eligibility";

// Ana wants FROG and looks at the $25 Pokémon Pack. Its tiers top out at $20, $50, $200 and $600 of insured value and
// its machine buys a Card back at 85%, so the largest sale it can give is $510. Each test changes one fact about FROG,
// the Pack or the swap routes and reads the verdict.
const NOW = Date.parse("2026-12-11T12:00:00Z");
const USDC = 1_000_000n;
const FROG = "FRoG5kJpPq8pump111111111111111111111111111";

const pokemon = CATEGORIES.find((c) => c.id === "pokemon") as Pack["category"];

function pack25(over: Partial<Pack> = {}): Pack {
  return {
    code: "pokemon_25",
    name: "Pokémon Pack",
    category: pokemon,
    price: 25,
    buybackPct: 85,
    isPublic: true,
    tiers: [
      { key: "common", odds: 0.75, from: 10, to: 20, stock: 500 },
      { key: "uncommon", odds: 0.2, from: 20, to: 50, stock: 120 },
      { key: "rare", odds: 0.045, from: 50, to: 200, stock: 30 },
      { key: "epic", odds: 0.005, from: 200, to: 600, stock: 4 },
    ],
    ev: 0.75 * 15 + 0.2 * 30 + 0.045 * 100 + 0.005 * 300,
    ...over,
  };
}

/** A reading whose tier means agree with the Pack's stated value. */
const STOCK: StockValues = {
  date: "2026-12-11",
  tiers: [
    { n: 500, from: 10, meanCents: 1500 },
    { n: 120, from: 20, meanCents: 3000 },
    { n: 30, from: 50, meanCents: 10000 },
    { n: 4, from: 200, meanCents: 30000 },
  ],
};

const SAFE: SafetyCheck = {
  trustScore: 80,
  mintAuthority: false,
  freezeAuthority: false,
  holders: 12_000,
  top10Pct: 30,
  poolUsd: 900_000,
  firstPoolAt: NOW - 30 * 24 * 3600_000,
};

function frog(over: Partial<TokenFacts> = {}): TokenFacts {
  return {
    network: "mainnet",
    mint: FROG,
    name: "Frog",
    symbol: "FROG",
    decimals: 6,
    market: { reserveUsd: 900_000, priceUsd: 0.001, volume24hUsd: 250_000, readAt: NOW },
    safety: SAFE,
    ...over,
  };
}

/** Routes quoted a moment ago: $25 buys 25,000 FROG at CoinGecko's price less 0.2% impact; sales up to `upTo` pass. */
function reach(upTo: bigint, over: Partial<Extract<RouteReach, { kind: "checked" }>> = {}): RouteReach {
  return {
    kind: "checked",
    at: NOW,
    quotes: [{ usdc: 25n * USDC, out: 24_950_000_000n, impact: 0.002 }],
    upTo,
    ...over,
  };
}

const judge = (input: Partial<Parameters<typeof packEligibility>[0]> = {}) =>
  packEligibility({
    token: frog(),
    catalogueAt: NOW,
    pack: pack25(),
    stock: STOCK,
    reach: reach(510n * USDC),
    usdcUsd: 1,
    now: NOW,
    ...input,
  });

describe("a Pack whose every sale FROG's routes can take", () => {
  it("is Available, naming the largest sale it checked", () => {
    expect(judge()).toEqual({
      state: "available",
      reason: "Every pull's sale, up to $510, can be swapped into FROG now.",
    });
  });
});

describe("a shallow market: $25 of FROG quotes, a $510 sale does not", () => {
  const shallow = reach(170n * USDC, {
    refused: {
      usdc: 510n * USDC,
      reason: "Buying this much would move its price 7.2%: too much to swap into.",
    },
  });

  it("is Limited, naming the sales the swap can't take, their chance and what Ana keeps instead", () => {
    expect(judge({ reach: shallow })).toEqual({
      state: "limited",
      reason:
        "A pull that sells for over $170 can't be swapped into FROG now (up to 0.5% of pulls): you would keep that Card, or sell it for USDC.",
      unquotable: { aboveUsdc: String(170n * USDC), chance: 0.005 },
    });
  });

  it("counts every tier whose top sale is past the routes' reach", () => {
    const shallower = reach(42_500_000n, { refused: { usdc: 170n * USDC, reason: "No swap route." } });
    expect(judge({ reach: shallower })).toMatchObject({
      state: "limited",
      unquotable: { aboveUsdc: "42500000", chance: 0.05 },
    });
  });

  it("is Unavailable when the Pack's own price can't buy FROG", () => {
    const none = reach(17n * USDC, {
      refused: { usdc: 25n * USDC, reason: "No swap route can buy it with USDC right now." },
    });
    expect(judge({ reach: none })).toEqual({
      state: "unavailable",
      reason: "A $25 buy of FROG can't be quoted. No swap route can buy it with USDC right now.",
    });
  });
});

describe("the sale sizes a Pack's routes are checked at", () => {
  it("are its price and each pullable tier's top Buyback Price, rising and in USDC base units", () => {
    expect(saleSizes(pack25())).toEqual([17n * USDC, 25n * USDC, 42_500_000n, 170n * USDC, 510n * USDC]);
  });

  it("skip a tier the Pack can't pull", () => {
    const pack = pack25();
    pack.tiers[3] = { key: "epic", odds: 0, from: 200, to: 600, stock: 0 };
    expect(saleSizes(pack).at(-1)).toBe(170n * USDC);
  });
});

describe("the limits, each tested on both sides", () => {
  const fresh = TOKEN_PACK_LIMITS.freshMs;

  it("takes a market read up to a minute ago and refuses one read a minute ago or more", () => {
    const at = (readAt: number) =>
      frog({ market: { ...(frog().market as NonNullable<TokenFacts["market"]>), readAt } });
    expect(fresh).toBe(60_000);
    expect(judge({ token: at(NOW - fresh + 1) }).state).toBe("available");
    expect(judge({ token: at(NOW - fresh) })).toEqual({
      state: "unavailable",
      reason: "FROG's price is over a minute old. Try again for a fresh one.",
    });
  });

  it("takes routes quoted up to a minute ago and refuses older ones", () => {
    expect(judge({ reach: reach(510n * USDC, { at: NOW - fresh + 1 }) }).state).toBe("available");
    expect(judge({ reach: reach(510n * USDC, { at: NOW - fresh }) })).toEqual({
      state: "unavailable",
      reason: "FROG's swap routes were quoted over a minute ago. Try again for fresh ones.",
    });
  });

  it("takes a route whose price is 5% from CoinGecko's and refuses one past 5%", () => {
    // At $0.001 per FROG, $25 buys 23,809.523810 at +5% or 26,315.789473 at -5%, rounded inward.
    expect(TOKEN_PACK_LIMITS.maxDivergence).toBe(0.05);
    const quoted = (out: bigint, impact = 0) =>
      judge({ reach: reach(510n * USDC, { quotes: [{ usdc: 25n * USDC, out, impact }] }) });
    expect(quoted(23_809_523_810n).state).toBe("available");
    expect(quoted(23_750_000_000n).state).toBe("unavailable");
    expect(quoted(26_315_789_473n).state).toBe("available");
    expect(quoted(26_250_000_000n).state).toBe("available");
    expect(quoted(23_749_000_000n)).toEqual({
      state: "unavailable",
      reason: "CoinGecko's price for FROG and its best swap route disagree by over 5%. Try again later.",
    });
    expect(quoted(26_251_000_000n).state).toBe("available");
    expect(quoted(26_316_000_000n).state).toBe("unavailable");
    // A route 3% short that also moves the price 3% is CoinGecko's price, moved: it agrees.
    expect(quoted(24_250_000_000n, 0.03).state).toBe("available");
  });

  it("takes a token traded in the last 24 hours and refuses one nobody traded", () => {
    const traded = (volume24hUsd: number) =>
      frog({ market: { reserveUsd: 900_000, priceUsd: 0.001, volume24hUsd, readAt: NOW } });
    expect(judge({ token: traded(0.01) }).state).toBe("available");
    expect(judge({ token: traded(0) })).toEqual({
      state: "unavailable",
      reason: "Nobody traded FROG in the last 24 hours, so its price is out of date.",
    });
  });

  it("takes a stock reading 1.9% from the Pack's stated value and refuses one past 2%", () => {
    expect(TOKEN_PACK_LIMITS.stockEvTolerance).toBe(0.02);
    const ev = pack25().ev as number;
    expect(judge({ pack: pack25({ ev: ev / 1.019 }) }).state).toBe("available");
    expect(judge({ pack: pack25({ ev: ev / 1.021 }) })).toEqual({
      state: "unavailable",
      reason:
        "What this Pack holds changed since Kasor last read it, so its sales can't be judged until it is read again.",
    });
  });

  it("takes a tier holding 5% more Cards than it was read with, and refuses one past 5% or a tier that moved", () => {
    expect(TOKEN_PACK_LIMITS.stockCountTolerance).toBe(0.05);
    const withCommon = (stock: number, from = 10) =>
      pack25({ tiers: pack25().tiers.map((t) => (t.key === "common" ? { ...t, stock, from } : t)) });
    expect(judge({ pack: withCommon(525) }).state).toBe("available");
    expect(judge({ pack: withCommon(475) }).state).toBe("available");
    expect(judge({ pack: withCommon(526) }).state).toBe("unavailable");
    expect(judge({ pack: withCommon(474) }).state).toBe("unavailable");
    expect(judge({ pack: withCommon(500, 12) }).reason).toBe(
      "What this Pack holds changed since Kasor last read it, so its sales can't be judged until it is read again.",
    );
  });
});

describe("a Pack that can't be judged", () => {
  it("is Unavailable with no stock reading, rather than counting its Cards as none", () => {
    expect(judge({ stock: undefined })).toEqual({
      state: "unavailable",
      reason: "Kasor has not read what this Pack holds yet, so its sales can't be judged.",
    });
  });

  it("withholds a Pack when a pullable tier has no current count, without calling it empty", () => {
    const pack = pack25();
    pack.tiers[2] = { key: "rare", odds: 0.045, from: 50, to: 200, stock: undefined };
    expect(judge({ pack })).toEqual({
      state: "unavailable",
      reason: "One of this Pack's tiers has no stock count. Try again later.",
    });
  });

  it("is Unavailable when a tier it can pull is empty", () => {
    const pack = pack25();
    pack.tiers[2] = { key: "rare", odds: 0.045, from: 50, to: 200, stock: 0 };
    expect(judge({ pack })).toEqual({
      state: "unavailable",
      reason: "One of this Pack's tiers is empty, so it can't be opened now.",
    });
  });

  it("is Unavailable when its reading counts no Card in a tier it can pull", () => {
    const stock = { ...STOCK, tiers: STOCK.tiers.map((t, i) => (i === 3 ? { ...t, n: 0 } : t)) };
    expect(judge({ stock }).state).toBe("unavailable");
  });
});

describe("a token that fails before any Pack is judged", () => {
  it("names the market a CoinGecko safety check refuses", () => {
    const young = frog({ safety: { ...(SAFE as object), firstPoolAt: NOW - 27 * 3600_000 } });
    expect(judge({ token: young })).toEqual({
      state: "unavailable",
      reason: "Its market opened 27 hours ago: too new to trust its price.",
    });
  });

  it("words a low trust score for a token Ana receives, not one she pays with", () => {
    const low = frog({ safety: { ...(SAFE as object), trustScore: 46 } });
    expect(judge({ token: low }).reason).toBe("CoinGecko scores its trust 46 of 100: too low to swap into.");
  });

  it("says when its safety checks could not be read", () => {
    expect(judge({ token: frog({ safety: "unread" }) }).reason).toBe(
      "Its safety checks could not be read. Try again shortly.",
    );
  });

  it("says the swap service is busy, without blaming the token", () => {
    expect(judge({ reach: { kind: "busy" } })).toEqual({
      state: "unavailable",
      reason: "The swap service is busy, so FROG's routes can't be checked now. Try again in a moment.",
    });
  });
});

describe("USDC as the destination", () => {
  it("is Available with no route: a sale already pays USDC", () => {
    const usdc = frog({
      mint: "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v",
      symbol: "USDC",
      name: "USD Coin",
      safety: undefined,
    });
    expect(judge({ token: usdc, reach: { kind: "busy" } })).toEqual({
      state: "available",
      reason: "A sale pays USDC already: nothing is swapped.",
    });
  });
});

describe("amounts in the reasons", () => {
  it("are whole dollars when whole and cents otherwise, with thousands separated", () => {
    const big = pack25({ tiers: [{ key: "common", odds: 1, from: 10, to: 5001, stock: 9 }], ev: 25 });
    const verdict = packEligibility({
      token: frog(),
      catalogueAt: NOW,
      pack: big,
      stock: {
        date: "2026-12-11",
        tiers: [{ n: 9, from: 10, meanCents: 2500 }],
      },
      reach: reach(4_250_850_000n),
      usdcUsd: 1,
      now: NOW,
    });
    expect(verdict.reason).toContain("up to $4,250.85");
  });
});

it("does not offer a pair when activity, buyback terms or tier odds are incomplete", () => {
  expect(
    judge({ token: frog({ market: { reserveUsd: 900_000, priceUsd: 0.001, readAt: NOW } }) }).state,
  ).toBe("unavailable");
  expect(judge({ pack: pack25({ buybackPct: 0 }) }).state).toBe("unavailable");
  const pack = pack25();
  pack.tiers[3].odds = 0.004;
  expect(judge({ pack }).state).toBe("unavailable");
});

it("blocks missing liquidity and a price older than the catalogue, even for a USDC sale", () => {
  expect(judge({ token: frog({ market: { ...frog().market, reserveUsd: 0 } }) }).state).toBe("unavailable");
  const usdc = frog({
    mint: "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v",
    market: { ...frog().market, readAt: NOW - 60_000 },
  });
  expect(judge({ token: usdc }).state).toBe("unavailable");
});

it("does not refuse a small Pack over a divergent quote beyond its range", () => {
  const quotes = [
    { usdc: 25n * USDC, out: 25_000_000_000n, impact: 0 },
    { usdc: 1000n * USDC, out: 500_000_000_000n, impact: 0 },
  ];
  expect(judge({ reach: reach(1000n * USDC, { quotes }) }).state).toBe("available");
});
