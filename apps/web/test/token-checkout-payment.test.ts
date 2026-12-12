import { expect, it } from "vitest";
import { checkInputQuote, checkPayment } from "@/lib/checkout/payment";
import type { SwapQuote } from "@/lib/tokenSwap";
import { BEN_REPORT } from "./fixtures/token-pay";

const offer = { code: "pokemon_25", price: 25, eligibility: { state: "available", reason: "" } } as const;
const order = {
  offer,
  cost: 25_000_000n,
  mint: "FROG",
  swaps: true,
  session: {
    kind: "public",
    id: "a",
    source: "direct",
    state: "opened",
    wallet: "Ana",
    destination: "FROG",
    packs: ["pokemon_25"] as string[],
  },
  wallet: "Ana",
} as const;
const fresh = {
  wallet: "Ana",
  balance: 25_000_000n,
  terms: { price: 25_000_000n, inStock: true },
  offer,
  mint: "FROG",
  swaps: true,
};

it("stops an old approval after a price, stock, fallback, wallet, network or USDC change", () => {
  expect(() => checkPayment(order, fresh)).not.toThrow();
  for (const change of [
    { terms: { ...fresh.terms, price: 26_000_000n } },
    { terms: { ...fresh.terms, inStock: false } },
    { offer: { ...offer, eligibility: { state: "limited", reason: "Large sales cannot swap" } } },
    { offer: undefined },
    { mint: "OTHER" },
    { swaps: false },
    { wallet: "Ben" },
    { balance: 24_999_999n },
  ] as const)
    expect(() => checkPayment(order, { ...fresh, ...change })).toThrow();
});

it("a paid or still confirming session cannot fund another Pack", () => {
  for (const change of [{ state: "paid" }, { confirming: { code: offer.code } }] as const)
    expect(() => checkPayment({ ...order, session: { ...order.session, ...change } }, fresh)).toThrow();
});

it.each(["SOL-mint", "TROLL-mint"])(
  "rechecks the selected input %s independently of the destination",
  (mint) => {
    const quote = { mode: "ExactOut", spendMax: 200n, receiveMin: 12_200_000n, impact: 0, raw: {} } as const;
    const check = (report = BEN_REPORT, current: SwapQuote = quote) =>
      checkInputQuote({ report: BEN_REPORT, mint, quote }, report, current);
    expect(() => check()).not.toThrow();
    expect(() => check({ ...BEN_REPORT, short: "12500000" })).toThrow();
    expect(() => check({ ...BEN_REPORT, tokens: [] })).toThrow();
    expect(() => check(BEN_REPORT, { ...quote, spendMax: 201n })).toThrow();
  },
);

it("recovers an uncertain input by signature and only releases a new swap after proven failure", async () => {
  const { inputPayment } = await import("@/lib/checkout/inputPayment");
  const storage = new Map<string, string>();
  const reopen = () =>
    inputPayment("session", {
      setItem: (key, value) => {
        storage.set(key, value);
      },
      getItem: (key) => storage.get(key) ?? null,
      removeItem: (key) => {
        storage.delete(key);
      },
    });
  const attempt = { signature: "5".repeat(88), lastValidBlockHeight: 55n };
  const chain = { status: async () => undefined, blockHeight: async () => 55n };
  reopen().start(attempt);
  expect(await reopen().read(chain)).toBe("pending");
  expect(() => reopen().start(attempt)).toThrow();
  expect(await reopen().read({ ...chain, blockHeight: async () => 56n })).toBe("unpaid");
  reopen().start(attempt);
  expect(await reopen().read({ ...chain, status: async () => ({ status: "landed" }) })).toBe("swapped");
  expect(await reopen().read(chain)).toBe("swapped");
  expect(() => reopen().start(attempt)).toThrow();
});
