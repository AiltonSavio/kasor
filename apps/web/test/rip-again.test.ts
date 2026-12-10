import { describe, expect, it } from "vitest";
import { SPEC_LIMITS } from "../src/lib/borrow";
import { NETWORKS } from "../src/lib/config";
import { CATEGORIES, type Pack } from "../src/lib/packs";
import {
  limitWords,
  noneWords,
  noOfferWords,
  ripAgainOffer,
  ripAgainPacks,
  ripAgainRows,
  startingPack,
  tileLine,
} from "../src/lib/ripAgain";

const usdc = (dollars: number) => BigInt(Math.round(dollars * 1_000_000));
const PACK_25 = { price: usdc(25), inStock: true };

describe("what a Card can fund towards another pack", () => {
  it("Ana's $38 Card funds a $25 pack in full: borrow $25.00, fee $0.25, repay $25.25", () => {
    expect(ripAgainOffer({ buyback: usdc(38), limits: SPEC_LIMITS, pack: PACK_25, walletUsdc: 0n })).toEqual({
      ok: true,
      borrow: usdc(25),
      topUp: 0n,
      fee: usdc(0.25),
      repay: usdc(25.25),
      limit: undefined,
    });
  });

  it("a $20 Card borrows its most, $18.00, and the wallet adds the other $7.00", () => {
    expect(
      ripAgainOffer({ buyback: usdc(20), limits: SPEC_LIMITS, pack: PACK_25, walletUsdc: usdc(10) }),
    ).toEqual({
      ok: true,
      borrow: usdc(18),
      topUp: usdc(7),
      fee: usdc(0.18),
      repay: usdc(18.18),
      limit: "card",
    });
  });

  it("offers nothing when the wallet cannot add the rest, and says how much more it needs", () => {
    expect(
      ripAgainOffer({ buyback: usdc(20), limits: SPEC_LIMITS, pack: PACK_25, walletUsdc: usdc(5) }),
    ).toEqual({
      ok: false,
      reason: "wallet-short",
      borrow: usdc(18),
      short: usdc(2),
      limit: "card",
    });
  });

  it("offers nothing on a $5 Card, which lends $4.50, below the smallest amount to borrow", () => {
    expect(
      ripAgainOffer({ buyback: usdc(5), limits: SPEC_LIMITS, pack: PACK_25, walletUsdc: usdc(100) }),
    ).toEqual({
      ok: false,
      reason: "card-too-small",
      smallest: usdc(5),
    });
  });

  it("offers nothing when the Pool holds less than the smallest amount to borrow, and blames the Pool", () => {
    const limits = { ...SPEC_LIMITS, poolFunds: usdc(3) };
    expect(ripAgainOffer({ buyback: usdc(38), limits, pack: PACK_25, walletUsdc: usdc(100) })).toEqual({
      ok: false,
      reason: "pool-short",
      smallest: usdc(5),
    });
  });

  it("when the Pool has $10 left, a $38 Card borrows $10 and the wallet adds $15", () => {
    const limits = { ...SPEC_LIMITS, poolFunds: usdc(10) };
    expect(ripAgainOffer({ buyback: usdc(38), limits, pack: PACK_25, walletUsdc: usdc(15) })).toMatchObject({
      ok: true,
      borrow: usdc(10),
      topUp: usdc(15),
      limit: "pool",
    });
  });

  it("on mainnet's launch settings a $100 Card borrows the $35 a Loan allows towards a $50 pack", () => {
    const limits = { ...SPEC_LIMITS, ...NETWORKS.mainnet.limits };
    const pack = { price: usdc(50), inStock: true };
    expect(ripAgainOffer({ buyback: usdc(100), limits, pack, walletUsdc: usdc(15) })).toEqual({
      ok: true,
      borrow: usdc(35),
      topUp: usdc(15),
      fee: usdc(0.35),
      repay: usdc(35.35),
      limit: "loan",
    });
    expect(ripAgainOffer({ buyback: usdc(100), limits, pack, walletUsdc: 0n })).toEqual({
      ok: false,
      reason: "wallet-short",
      borrow: usdc(35),
      short: usdc(15),
      limit: "loan",
    });
  });

  it("offers nothing for a pack that costs less than the smallest amount to borrow, which a Draw would refuse", () => {
    const limits = { ...SPEC_LIMITS, minDraw: usdc(30) };
    expect(ripAgainOffer({ buyback: usdc(100), limits, pack: PACK_25, walletUsdc: usdc(100) })).toEqual({
      ok: false,
      reason: "pack-below-smallest",
      smallest: usdc(30),
    });
  });

  it("offers nothing for a pack that is out of stock", () => {
    const pack = { price: usdc(25), inStock: false };
    expect(ripAgainOffer({ buyback: usdc(38), limits: SPEC_LIMITS, pack, walletUsdc: usdc(100) })).toEqual({
      ok: false,
      reason: "empty",
    });
  });
});

describe("why a Card offers no pack, in plain words", () => {
  it("names the amount the wallet is short, and the limit that kept the Card from covering the pack", () => {
    expect(
      noOfferWords({ ok: false, reason: "wallet-short", borrow: usdc(35), short: usdc(15), limit: "loan" }),
    ).toBe(
      "Your Card can borrow $35.00 towards this pack, the most one Loan allows. Add $15.00 to your wallet to rip it.",
    );
    expect(
      noOfferWords({ ok: false, reason: "wallet-short", borrow: usdc(10), short: usdc(15), limit: "pool" }),
    ).toBe(
      "Your Card can borrow $10.00 towards this pack, what the Pool can lend right now. Add $15.00 to your wallet to rip it.",
    );
    expect(
      noOfferWords({ ok: false, reason: "wallet-short", borrow: usdc(18), short: usdc(2), limit: "card" }),
    ).toBe("Your Card can borrow $18.00 towards this pack. Add $2.00 to your wallet to rip it.");
  });

  it("says the Card is too small, the Pool is short, or the pack is empty", () => {
    expect(noOfferWords({ ok: false, reason: "card-too-small", smallest: usdc(5) })).toBe(
      "This Card is too small to borrow against: the smallest amount to borrow is $5.00.",
    );
    expect(noOfferWords({ ok: false, reason: "pool-short", smallest: usdc(5) })).toBe(
      "The Pool cannot lend the smallest amount, $5.00, right now. Try again later.",
    );
    expect(noOfferWords({ ok: false, reason: "empty" })).toBe("This pack is sold out right now.");
    expect(noOfferWords({ ok: false, reason: "pack-below-smallest", smallest: usdc(30) })).toBe(
      "This pack costs less than the smallest amount to borrow, $30.00.",
    );
  });
});

const category = (id: string) => CATEGORIES.find((c) => c.id === id) ?? CATEGORIES[0];
const pack = (code: string, price: number, franchise = "pokemon", stock = 10): Pack => ({
  code,
  name: code,
  category: category(franchise),
  price,
  buybackPct: 0.85,
  isPublic: true,
  tiers: [{ key: "common", odds: 1, from: 0, to: price, stock }],
});
const LIST = [
  pack("pokemon_1000", 1000),
  pack("onepiece_25", 25, "onepiece"),
  pack("pokemon_50", 50),
  pack("pokemon_25", 25),
  pack("eipokemon_100", 100),
  pack("onepiece_50", 50, "onepiece"),
];

describe("the packs Rip again shows", () => {
  it("are the three cheapest of the franchise the Card was pulled from", () => {
    expect(ripAgainPacks(LIST, LIST[3]).map((p) => p.code)).toEqual([
      "pokemon_25",
      "pokemon_50",
      "eipokemon_100",
    ]);
    expect(ripAgainPacks(LIST, LIST[1]).map((p) => p.code)).toEqual(["onepiece_25", "onepiece_50"]);
  });

  it("are the three cheapest of all when the Card's pack is not known", () => {
    expect(ripAgainPacks(LIST, undefined).map((p) => p.code)).toEqual([
      "onepiece_25",
      "pokemon_25",
      "pokemon_50",
    ]);
  });
});

describe("each pack's tile on Rip again", () => {
  const rows = (walletUsdc: bigint, buyback = usdc(38)) =>
    ripAgainRows({ packs: ripAgainPacks(LIST, LIST[3]), buyback, limits: SPEC_LIMITS, walletUsdc });

  it("says a pack the Card covers is fully covered, and what the wallet adds to one it does not", () => {
    expect(rows(usdc(40)).map((r) => tileLine(r.offer))).toEqual([
      "Fully covered",
      "$15.80 from your wallet",
      "Add $25.80 to your wallet",
    ]);
  });

  it("says a pack with no stock left is sold out", () => {
    const [row] = ripAgainRows({
      packs: [pack("pokemon_25", 25, "pokemon", 0)],
      buyback: usdc(38),
      limits: SPEC_LIMITS,
      walletUsdc: 0n,
    });
    expect(tileLine(row.offer)).toBe("Sold out");
  });

  it("starts on the pack asked for, else the pack the Card came from, else the first the Card can rip", () => {
    const r = rows(usdc(40));
    expect(startingPack(r, "pokemon_50", "pokemon_25")).toBe("pokemon_50");
    expect(startingPack(r, undefined, "pokemon_50")).toBe("pokemon_50");
    expect(startingPack(r, "eipokemon_100", "pokemon_50")).toBe("pokemon_50");
    expect(startingPack(r, undefined, "onepiece_25")).toBe("pokemon_25");
    expect(startingPack(rows(0n, usdc(1)), undefined, undefined)).toBeUndefined();
  });
});

describe("what the sheet says above the packs", () => {
  const rows = (walletUsdc: bigint, buyback: bigint, packs = ripAgainPacks(LIST, LIST[3])) =>
    ripAgainRows({ packs, buyback, limits: SPEC_LIMITS, walletUsdc });

  it("nothing while a pack can be ripped", () => {
    expect(noneWords(rows(usdc(40), usdc(38)))).toBeUndefined();
  });

  it("the Card's own reason when it lends too little for any pack", () => {
    expect(noneWords(rows(usdc(40), usdc(5)))).toBe(noOfferWords(rows(usdc(40), usdc(5))[0].offer as never));
  });

  it("what the Card lends towards a pack when every pack needs more from the wallet", () => {
    expect(noneWords(rows(0n, usdc(9)))).toBe(
      "Your Card can borrow $8.10 towards a pack. Add what a pack shows to your wallet to rip it.",
    );
  });

  it("that each pack says why when their reasons differ, never one pack's reason for all", () => {
    const packs = [pack("pokemon_25", 25, "pokemon", 0), pack("pokemon_50", 50, "pokemon")];
    expect(noneWords(rows(0n, usdc(20), packs))).toBe(
      "None of these packs can be ripped with this Card right now. Each one says why.",
    );
  });
});

describe("the limit that kept a Card from covering its pack", () => {
  it("is named under the figures, beside what the wallet adds", () => {
    const offer = (buyback: number, pool?: number) =>
      ripAgainOffer({
        buyback: usdc(buyback),
        limits: pool === undefined ? SPEC_LIMITS : { ...SPEC_LIMITS, poolFunds: usdc(pool) },
        pack: PACK_25,
        walletUsdc: usdc(40),
      });
    expect(limitWords(offer(38), SPEC_LIMITS)).toBeUndefined();
    expect(limitWords(offer(20), SPEC_LIMITS)).toBe(
      "Your Card borrows up to 90% of its Buyback Price. Your wallet adds the rest.",
    );
    expect(limitWords(offer(38, 10), SPEC_LIMITS)).toBe(
      "Your Card borrows what the Pool can lend right now. Your wallet adds the rest.",
    );
  });
});
