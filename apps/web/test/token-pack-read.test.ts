import { describe, expect, it } from "vitest";
import type { Pack } from "@/lib/packs";
import { CATEGORIES } from "@/lib/packs";
import type { Safety } from "@/lib/tokenVerdict";
import { createCoinGecko } from "@/server/coingecko";
import { findTokens, readIdentity, readTokenPacks, tokenRefusal } from "@/server/tokenPack/read";
import { coinGeckoFake, MINTS } from "./support/coingeckoFake";

// Ana pastes mihao's mint (ticket 110's recordings: $0.00495, a $307,000 market, safe by CoinGecko's checks) and looks
// at two Packs: the $25 Pokémon Pack and a $50 One Piece Pack. Nothing here asks a swap route: a sale's swap is judged
// when a Card is sold.
const RECORDED_AT = Date.parse("2026-12-02T02:44:35Z");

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
function deps(packs: Pack[] | null = PACKS) {
  const fake = coinGeckoFake();
  const clock = { at: RECORDED_AT };
  const now = () => clock.at;
  const coingecko = createCoinGecko({ keys: { pro: "pro-key-111" }, fetch: fake.fetch, now });
  return {
    fake,
    clock,
    coingecko,
    deps: {
      coingecko,
      catalogue: async () => (packs ? { at: now() - 3600_000, packs } : undefined),
      network: "devnet" as const,
    },
  };
}

/** The same token with CoinGecko's checks saying what `safety` says. */
function withSafety(d: ReturnType<typeof deps>, safety: Partial<Safety> | Error) {
  const coingecko = {
    ...d.coingecko,
    safety: async () => {
      if (safety instanceof Error) throw safety;
      return safety as Safety;
    },
  };
  return { ...d.deps, coingecko };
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

describe("the Packs on sale for mihao", () => {
  it("are every Pack on sale, with no verdict and no reason: an empty tier or an hour-old list hides none", async () => {
    const report = await readTokenPacks(MINTS.mihao, deps().deps);
    expect(report?.token.symbol).toBe("mihao");
    expect(report?.packs).toEqual([
      { code: "pokemon_25", name: "Pokémon Pack", franchise: { id: "pokemon", label: "Pokémon" }, price: 25 },
      {
        code: "onepiece_50",
        name: "One Piece Pack",
        franchise: { id: "onepiece", label: "One Piece" },
        price: 50,
      },
    ]);
    expect(report).toMatchObject({ checkedAt: RECORDED_AT, swapsLive: false, priceUsd: 0.004950286033 });
    expect(report).not.toHaveProperty("noSwap");
    expect(report?.attribution.text).toBe("Powered by CoinGecko API");
  });

  it("are the same for XORA, whose market opened 27 hours ago: a new token is sold like any other", async () => {
    const report = await readTokenPacks(MINTS.xora, deps().deps);
    expect(report).not.toHaveProperty("noSwap");
    expect(report?.packs.map((p) => p.code)).toEqual(["pokemon_25", "onepiece_50"]);
  });

  it("asks CoinGecko for the token and its checks only: no price of USDC and no swap route", async () => {
    const d = deps();
    await readTokenPacks(MINTS.mihao, d.deps);
    expect(d.fake.asked.filter((a) => a.includes("simple/price"))).toEqual([]);
    expect(d.fake.asked.every((a) => a.includes("coingecko.com"))).toBe(true);
  });

  it("is dated when CoinGecko was asked: a price kept 59 s is shown as that old", async () => {
    const d = deps();
    await readTokenPacks(MINTS.mihao, d.deps);
    d.clock.at = RECORDED_AT + 59_999;
    expect(await readTokenPacks(MINTS.mihao, d.deps)).toMatchObject({ checkedAt: RECORDED_AT });
    expect(d.fake.asked.filter((a) => a.includes("/tokens/multi/"))).toHaveLength(1);

    d.clock.at = RECORDED_AT + 60_000;
    expect(await readTokenPacks(MINTS.mihao, d.deps)).toMatchObject({ checkedAt: RECORDED_AT + 60_000 });
    expect(d.fake.asked.filter((a) => a.includes("/tokens/multi/"))).toHaveLength(2);
  });

  it("are none while the Pack list can't be read, with nothing said against the token", async () => {
    const report = await readTokenPacks(MINTS.mihao, deps(null).deps);
    expect(report?.packs).toEqual([]);
    expect(report).not.toHaveProperty("noSwap");
  });

  it("is nothing for a mint CoinGecko does not know", async () => {
    expect(await readTokenPacks(MINTS.unknown, deps().deps)).toBeUndefined();
  });
});

describe("a token whose creator still holds an authority over it", () => {
  it.each([
    [
      "can mint more",
      { mintAuthority: true, freezeAuthority: false },
      "mihao's creator can still mint more of it, so Kasor does not swap a sale into it.",
    ],
    [
      "can freeze it",
      { mintAuthority: false, freezeAuthority: true },
      "mihao's creator can freeze it in your wallet, so Kasor does not swap a sale into it.",
    ],
  ])(
    "%s: every Pack stays on sale, and the report says a sale is not swapped into it",
    async (_, safety, noSwap) => {
      const d = withSafety(deps(), safety);
      const report = await readTokenPacks(MINTS.mihao, d);
      expect(report).toMatchObject({ noSwap });
      expect(report?.packs.map((p) => p.code)).toEqual(["pokemon_25", "onepiece_50"]);
      expect(await tokenRefusal(MINTS.mihao, "mihao", d.coingecko)).toBe(noSwap);
    },
  );

  it("is swapped into when CoinGecko scores it trusted: a bridged token keeps an authority", async () => {
    const d = withSafety(deps(), { mintAuthority: true, freezeAuthority: true, trustScore: 70 });
    expect(await readTokenPacks(MINTS.mihao, d)).not.toHaveProperty("noSwap");
  });

  it("is swapped into when its checks can't be read: a failed read refuses nothing", async () => {
    const d = withSafety(deps(), new Error("CoinGecko is down"));
    expect(await readTokenPacks(MINTS.mihao, d)).not.toHaveProperty("noSwap");
    expect(await tokenRefusal(MINTS.mihao, "mihao", d.coingecko)).toBeUndefined();
  });

  it("never refuses USDC, which keeps both authorities", async () => {
    const d = withSafety(deps(), { mintAuthority: true, freezeAuthority: true });
    expect(await readTokenPacks(MINTS.usdc, d)).not.toHaveProperty("noSwap");
    expect(await tokenRefusal(MINTS.usdc, "USDC", d.coingecko)).toBeUndefined();
  });
});

describe("a pasted mint's listing", () => {
  it("says whether CoinGecko lists it as a coin: mihao is, XORA is not", async () => {
    expect((await findTokens(MINTS.mihao, deps().deps)).tokens[0]?.listed).toBe(true);
    expect((await findTokens(MINTS.xora, deps().deps)).tokens[0]?.listed).toBe(false);
  });
});
