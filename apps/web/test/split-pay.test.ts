import { describe, expect, it } from "vitest";
import { SPEC_LIMITS } from "../src/lib/borrow";
import { payOptions } from "../src/lib/packSplit/pay";

const NOW = 1_800_000_000n;
const card = (address: string, buyback: bigint, endsIn = 3 * 86_400) =>
  ({
    card: { address, name: address },
    buyback,
    buybackEndsAt: new Date(Number(NOW + BigInt(endsIn)) * 1000),
    packType: "x",
  }) as never;
const LATIOS = card("Latios", 30_000_000n);
const TINY = card("Tiny", 1_000_000n);
const PRICE = 10_570_000n;

describe("paying for a split seat", () => {
  it("starts on the wallet when it holds the price, and still offers the Cards", () => {
    const o = payOptions({
      balance: 97_920_000n,
      price: PRICE,
      cards: [LATIOS],
      limits: SPEC_LIMITS,
      now: NOW,
    });
    expect(o.wallet.enough).toBe(true);
    expect(o.chosen).toEqual({ kind: "wallet" });
    expect(o.cards.map((c) => c.reveal.card.address)).toEqual(["Latios"]);
  });

  it("starts on the first Card that can borrow the price when the wallet is short, and leaves out a Card that cannot", () => {
    const o = payOptions({
      balance: 2_350_000n,
      price: PRICE,
      cards: [TINY, LATIOS],
      limits: SPEC_LIMITS,
      now: NOW,
    });
    expect(o.wallet.enough).toBe(false);
    expect(o.cards.map((c) => c.reveal.card.address)).toEqual(["Latios"]);
    expect(o.chosen).toEqual({ kind: "card", card: "Latios" });
  });

  it("keeps the Player's own pick while it can still pay", () => {
    const picked = { kind: "card", card: "Latios" } as const;
    const o = payOptions({
      balance: 97_920_000n,
      price: PRICE,
      cards: [LATIOS],
      limits: SPEC_LIMITS,
      picked,
      now: NOW,
    });
    expect(o.chosen).toEqual(picked);
  });

  it("keeps the wallet when the Player picks it while it is short: a token they hold can pay the rest", () => {
    const o = payOptions({
      balance: 2_350_000n,
      price: PRICE,
      cards: [LATIOS],
      limits: SPEC_LIMITS,
      picked: { kind: "wallet" },
      now: NOW,
    });
    expect(o.wallet.enough).toBe(false);
    expect(o.chosen).toEqual({ kind: "wallet" });
  });

  it("stays on the wallet when no Card can borrow the price either", () => {
    const o = payOptions({ balance: 2_350_000n, price: PRICE, cards: [TINY], limits: SPEC_LIMITS, now: NOW });
    expect(o.cards).toEqual([]);
    expect(o.chosen).toEqual({ kind: "wallet" });
  });

  it("leaves out a Card whose buyback ends too soon to borrow", () => {
    const late = card("Late", 30_000_000n, 30);
    const o = payOptions({
      balance: 2_350_000n,
      price: PRICE,
      cards: [late, LATIOS],
      limits: SPEC_LIMITS,
      now: NOW,
    });
    expect(o.cards.map((c) => c.reveal.card.address)).toEqual(["Latios"]);
  });
});
