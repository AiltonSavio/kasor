import { describe, expect, it } from "vitest";
import type { Pack } from "@/lib/packs";
import { CATEGORIES } from "@/lib/packs";
import { createCoinGecko } from "@/server/coingecko";
import type { StockValues } from "@/server/packSplit/pricing";
import { createTokenPackApi } from "@/server/tokenPack/api";
import {
  anyOpen,
  findTokens,
  judgeTokenPack,
  openPackCodes,
  readIdentity,
  readTokenPacks,
} from "@/server/tokenPack/read";
import { createRouteReader } from "@/server/tokenPack/routes";
import { coinGeckoFake, MINTS } from "./support/coingeckoFake";

// Ana pastes mihao's mint (ticket 110's recordings: $0.00495, a $307,000 market, safe by CoinGecko's checks) and looks
// at two Packs: the $25 Pokémon Pack and a $50 One Piece Pack whose rare tier is empty. Jupiter's routes into mihao
// are deep: every sale moves its price under 1%.
const RECORDED_AT = Date.parse("2026-12-02T02:44:35Z");
const USDC_USD = 0.999575;

const category = (id: string) => CATEGORIES.find((c) => c.id === id) as Pack["category"];
const PACKS: Pack[] = [
  {
    code: "pokemon_25",
    name: "Pokémon Pack",
    category: category("pokemon"),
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
  },
  {
    code: "onepiece_50",
    name: "One Piece Pack",
    category: category("onepiece"),
    price: 50,
    buybackPct: 85,
    isPublic: true,
    tiers: [
      { key: "common", odds: 0.8, from: 20, to: 40, stock: 300 },
      { key: "rare", odds: 0.2, from: 40, to: 400, stock: 0 },
    ],
    ev: 0.8 * 30 + 0.2 * 100,
  },
];
const STOCK: Record<string, StockValues> = {
  pokemon_25: {
    date: "2026-12-02",
    tiers: [
      { n: 500, from: 10, meanCents: 1500 },
      { n: 120, from: 20, meanCents: 3000 },
      { n: 30, from: 50, meanCents: 10000 },
      { n: 4, from: 200, meanCents: 30000 },
    ],
  },
};

function deepRoutes(priceUsd: number) {
  const asked: string[] = [];
  const get = async (url: string) => {
    const q = new URL(url).searchParams;
    asked.push(q.get("outputMint") ?? "");
    const usd = (Number(q.get("amount")) / 1e6) * USDC_USD;
    const impact = usd / 1_000_000;
    const out = BigInt(Math.floor((usd / priceUsd) * (1 - impact) * 1e6));
    return {
      status: 200,
      body: {
        inputMint: q.get("inputMint"),
        outputMint: q.get("outputMint"),
        swapMode: "ExactIn",
        routePlan: [
          { swapInfo: { inputMint: q.get("inputMint"), outputMint: q.get("outputMint") }, percent: 100 },
        ],
        inAmount: q.get("amount"),
        outAmount: String(out),
        otherAmountThreshold: String(out),
        priceImpactPct: String(impact),
      },
    };
  };
  return { get, asked };
}

function deps(routes = deepRoutes(0.004950286033), packs: Pack[] = PACKS) {
  const fake = coinGeckoFake();
  const clock = { at: RECORDED_AT };
  const now = () => clock.at;
  const coingecko = createCoinGecko({ keys: { pro: "pro-key-111" }, fetch: fake.fetch, now });
  const reread: string[] = [];
  return {
    fake,
    routes,
    clock,
    reread,
    deps: {
      coingecko,
      routes: createRouteReader({ get: routes.get, now }),
      catalogue: async () => ({ at: now(), packs }),
      stock: async () => ({
        stock: (code: string) => STOCK[code],
        stale: (code: string) => void reread.push(code),
      }),
      network: "devnet" as const,
      now,
    },
  };
}

describe("a token named by its mint", () => {
  it("is mihao on Solana, with its name, ticker, picture and decimals", async () => {
    expect(await readIdentity(MINTS.mihao, deps().deps)).toEqual({
      network: "mainnet",
      mint: MINTS.mihao,
      name: "ni hao cat",
      symbol: "mihao",
      decimals: 6,
      image:
        "https://coin-images.coingecko.com/coins/images/102180225/large/g1i6vgqt2s0oe4tclnb3j8zbg8jz.?1794394690",
    });
  });

  it("is unknown when CoinGecko lists no market at that address", async () => {
    expect(await readIdentity(MINTS.unknown, deps().deps)).toBeUndefined();
  });
});

describe("finding a token", () => {
  it("lists Solana's matches first and marks a same-named token on another network as not supported", async () => {
    const found = await findTokens("bonk", deps().deps);
    expect(found.tokens.map((t) => `${t.chain} ${t.symbol} ${t.supported}`)).toEqual([
      "Solana Bonk true",
      expect.stringMatching(/^Solana .* true$/),
      expect.stringMatching(/^Solana .* true$/),
      expect.stringMatching(/ Bonk false$/),
      expect.stringMatching(/ Bonk false$/),
      expect.stringMatching(/ Bonk false$/),
    ]);
    const bsc = found.tokens.find((t) => t.chain === "BNB Chain");
    expect(bsc).toMatchObject({
      mint: "0xa697e272a73744b343528c3bc4702f2565b2f422",
      reason: "This Bonk is on BNB Chain. Kasor sends Solana tokens only.",
    });
    expect(found.attribution.text).toBe("Powered by CoinGecko API");
  });

  it("puts the POPCAT CoinGecko lists as a coin above a copycat whose pool claims more money", async () => {
    // Recorded 2026-12-11: a token also called POPCAT sits in a pool claiming $212 million; CoinGecko lists no coin for it.
    const found = await findTokens("popcat", deps().deps);
    const popcats = found.tokens.filter((t) => t.symbol === "POPCAT" && t.supported);
    expect(popcats[0]).toMatchObject({ mint: "7GCihgDB8fe6KNjn2MYtkzZcRjQy3t9GHdC8uHYmW2hr", listed: true });
    expect(popcats.find((t) => t.mint === "6RLhPtPZGED9sdiwCKzhug6rej2tsL69rcPh4JHKK7cY")).toMatchObject({
      listed: false,
    });
    expect(found.tokens[0]?.mint).toBe("7GCihgDB8fe6KNjn2MYtkzZcRjQy3t9GHdC8uHYmW2hr");
  });

  it("looks a pasted Solana address up directly", async () => {
    const found = await findTokens(` ${MINTS.mihao} `, deps().deps);
    expect(found.tokens).toEqual([
      expect.objectContaining({ chain: "Solana", mint: MINTS.mihao, symbol: "mihao", supported: true }),
    ]);
  });

  it("says plainly when a pasted address is no token CoinGecko knows", async () => {
    const found = await findTokens(MINTS.unknown, deps().deps);
    expect(found).toMatchObject({
      tokens: [],
      note: "CoinGecko lists no Solana token at this address. Check you copied the token's mint, not a wallet or a pool.",
    });
  });

  it("asks nothing for fewer than two letters", async () => {
    const d = deps();
    expect(await findTokens("b", d.deps)).toMatchObject({
      tokens: [],
      note: "Type at least two letters, or paste a mint.",
    });
    expect(d.fake.asked).toEqual([]);
  });
});

describe("the Packs Ana could open for mihao", () => {
  it("judges each Pack: the Pokémon Pack Available, the One Piece Pack Unavailable as one tier is empty", async () => {
    const report = await readTokenPacks(MINTS.mihao, deps().deps);
    expect(report?.token.symbol).toBe("mihao");
    expect(report?.packs.map((p) => [p.code, p.franchise.label, p.price, p.eligibility.state])).toEqual([
      ["pokemon_25", "Pokémon", 25, "available"],
      ["onepiece_50", "One Piece", 50, "unavailable"],
    ]);
    expect(report?.packs[1]?.eligibility.reason).toBe(
      "One of this Pack's tiers is empty, so it can't be opened now.",
    );
    expect(report).toMatchObject({ checkedAt: RECORDED_AT, swapsLive: false, priceUsd: 0.004950286033 });
    expect(report?.attribution.text).toBe("Powered by CoinGecko API");
  });

  it("refuses every Pack for XORA, whose market is too new, without asking Jupiter", async () => {
    const d = deps();
    const report = await readTokenPacks(MINTS.xora, d.deps);
    expect(report?.problem).toBe("Its market opened 27 hours ago: too new to trust its price.");
    expect(report?.packs.every((p) => p.eligibility.state === "unavailable")).toBe(true);
    expect(d.routes.asked).toEqual([]);
  });

  it("needs no route for USDC: a sale already pays it", async () => {
    const d = deps();
    const report = await readTokenPacks(MINTS.usdc, d.deps);
    expect(report?.packs[0]?.eligibility.state).toBe("available");
    expect(d.routes.asked).toEqual([]);
  });

  it("is dated when CoinGecko and Jupiter were asked: a price kept 59 s is judged and shown as that old", async () => {
    const d = deps();
    await readTokenPacks(MINTS.mihao, d.deps);
    d.clock.at = RECORDED_AT + 59_999;
    const kept = await readTokenPacks(MINTS.mihao, d.deps);
    expect(kept).toMatchObject({ checkedAt: RECORDED_AT });
    expect(kept?.packs[0]?.eligibility.state).toBe("available");
    expect(d.fake.asked.filter((a) => a.includes("/tokens/multi/"))).toHaveLength(1);

    d.clock.at = RECORDED_AT + 60_000;
    const asked = await readTokenPacks(MINTS.mihao, d.deps);
    expect(asked).toMatchObject({ checkedAt: RECORDED_AT + 60_000 });
    expect(d.fake.asked.filter((a) => a.includes("/tokens/multi/"))).toHaveLength(2);
  });

  it("asks for a Pack to be read again when its reading no longer describes it", async () => {
    const moved = PACKS.map((p) =>
      p.code === "pokemon_25"
        ? { ...p, tiers: p.tiers.map((t) => (t.key === "epic" ? { ...t, stock: 5 } : t)) }
        : p,
    );
    const d = deps(deepRoutes(0.004950286033), moved);
    const report = await readTokenPacks(MINTS.mihao, d.deps);
    expect(report?.packs[0]?.eligibility).toEqual({
      state: "unavailable",
      reason:
        "What this Pack holds changed since Kasor last read it, so its sales can't be judged until it is read again.",
    });
    expect(d.reread).toEqual(["pokemon_25", "onepiece_50"]);
  });

  it("is nothing for a mint CoinGecko does not know", async () => {
    expect(await readTokenPacks(MINTS.unknown, deps().deps)).toBeUndefined();
  });
});

describe("the Packs a checkout may offer", () => {
  it("are the Available and Limited ones, from one report: one CoinGecko market read", async () => {
    const d = deps();
    expect(await openPackCodes(MINTS.mihao, d.deps)).toEqual(["pokemon_25"]);
    expect(d.fake.asked.filter((a) => a.includes("/tokens/multi/"))).toHaveLength(1);
  });

  it("are none for XORA, refused, or for a mint CoinGecko does not know", async () => {
    expect(await openPackCodes(MINTS.xora, deps().deps)).toEqual([]);
    expect(await openPackCodes(MINTS.unknown, deps().deps)).toEqual([]);
  });
});

describe("one Pack judged for a purchase", () => {
  it("gives the Pack's verdict by its code", async () => {
    expect(await judgeTokenPack(MINTS.mihao, "pokemon_25", deps().deps)).toMatchObject({
      state: "available",
    });
    expect(await judgeTokenPack(MINTS.mihao, "onepiece_50", deps().deps)).toMatchObject({
      state: "unavailable",
    });
  });

  it("refuses a Pack it does not list and a mint CoinGecko does not know", async () => {
    expect(await judgeTokenPack(MINTS.mihao, "lorcana_25", deps().deps)).toEqual({
      state: "unavailable",
      reason: "This Pack is not on sale now.",
    });
    expect(await judgeTokenPack(MINTS.unknown, "pokemon_25", deps().deps)).toEqual({
      state: "unavailable",
      reason: "CoinGecko lists no Solana token at this address.",
    });
  });

  it("says whether any Pack can be opened for a token", async () => {
    expect(await anyOpen(MINTS.mihao, deps().deps)).toBe(true);
    expect(await anyOpen(MINTS.xora, deps().deps)).toBe(false);
  });
});

describe("a pasted mint's listing", () => {
  it("says whether CoinGecko lists it as a coin: mihao is, XORA is not", async () => {
    expect((await findTokens(MINTS.mihao, deps().deps)).tokens[0]?.listed).toBe(true);
    expect((await findTokens(MINTS.xora, deps().deps)).tokens[0]?.listed).toBe(false);
  });
});

it("a current price cannot reopen a Pack on a minute-old catalogue, even for USDC", async () => {
  const d = deps();
  const current = { ...d.deps, catalogue: async () => ({ at: RECORDED_AT, packs: PACKS }) };
  d.clock.at += 59_999;
  expect(await openPackCodes(MINTS.usdc, current)).toEqual(["pokemon_25"]);
  d.clock.at += 1;
  expect(await openPackCodes(MINTS.usdc, current)).toEqual([]);
  expect((await judgeTokenPack(MINTS.mihao, "pokemon_25", current)).reason).toMatch(/stock/i);
  expect(d.routes.asked).toEqual([]);
});

it("checks the $25 Pack price itself even when smaller and larger buys work", async () => {
  const routes = deepRoutes(0.004950286033);
  const get = routes.get;
  routes.get = async (url) => {
    const answer = await get(url);
    if (new URL(url).searchParams.get("amount") === "25000000") answer.body.priceImpactPct = "0.06";
    return answer;
  };
  expect(await openPackCodes(MINTS.mihao, deps(routes).deps)).toEqual([]);
});

it("refuses a $25 route that disagrees with CoinGecko even when the smallest quote agrees", async () => {
  const routes = deepRoutes(0.004950286033);
  const get = routes.get;
  routes.get = async (url) => {
    const answer = await get(url);
    if (new URL(url).searchParams.get("amount") === "25000000") {
      answer.body.outAmount = "1000000000";
      answer.body.otherAmountThreshold = "990000000";
    }
    return answer;
  };
  expect(await openPackCodes(MINTS.mihao, deps(routes).deps)).toEqual([]);
});

it("includes the age of the shared USDC price when a different mint is opened", async () => {
  const d = deps();
  await d.deps.coingecko.usdcPrice("usd");
  d.clock.at += 59_999;
  expect((await readTokenPacks(MINTS.mihao, d.deps))?.checkedAt).toBe(RECORDED_AT);
  d.clock.at++;
  expect((await readTokenPacks(MINTS.mihao, d.deps))?.checkedAt).toBe(RECORDED_AT + 59_999);
});

it("prices the selected Pack against the same catalogue and stock used to judge it", async () => {
  const { deps: source } = deps();
  const reading = STOCK.pokemon_25;
  const stock = {
    ...reading,
    tiers: reading.tiers.map((t) => ({ ...t, values: Array(t.n).fill(t.meanCents) })),
  };
  let catalogues = 0;
  let stocks = 0;
  const api = createTokenPackApi({
    ...source,
    coingecko: () => source.coingecko,
    limiter: { hit: async () => ({ ok: true as const }) },
    catalogue: async () => {
      catalogues++;
      return source.catalogue();
    },
    stock: async () => {
      stocks++;
      return { stock: (code) => (code === "pokemon_25" ? stock : undefined), stale: () => undefined };
    },
  });
  const response = await api.packs(new Request("http://localhost/packs?compare=pokemon_25"), MINTS.usdc);
  expect(response.status).toBe(200);
  expect(await response.json()).toMatchObject({
    prices: { direct: { units: "25000000" }, typical: { units: "12750000" } },
  });
  expect({ catalogues, stocks }).toEqual({ catalogues: 1, stocks: 1 });
});

it("checks the sale itself against the current route limit even when a cheaper Pack remains available", async () => {
  const routes = deepRoutes(0.004950286033);
  const get = routes.get;
  routes.get = async (url) => {
    const answer = await get(url);
    if (BigInt(answer.body.inAmount ?? "0") > 25000000n) answer.body.priceImpactPct = "0.50";
    return answer;
  };
  const d = deps(routes).deps;
  expect(await openPackCodes(MINTS.mihao, d, 25000000n)).toEqual(["pokemon_25"]);
  expect(await openPackCodes(MINTS.mihao, d, 25000001n)).toEqual([]);
});
