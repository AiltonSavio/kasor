import { expect, it, vi } from "vitest";
import { checkInputQuote, checkPayment } from "@/lib/checkout/payment";
import type { SwapQuote } from "@/lib/tokenSwap";
import { BEN_REPORT } from "./fixtures/token-pay";

const offer = {
  code: "pokemon_25",
  price: 25,
  buybackPct: 90,
  tiers: [
    { key: "common", odds: 0.95, from: 5, to: 20, stock: 40 },
    { key: "epic", odds: 0.05, from: 200, to: 900, stock: 3 },
  ],
} satisfies Parameters<typeof checkPayment>[0]["offer"];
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

it("stops an old approval after a price, odds, contents, stock, wallet, network or USDC change", () => {
  expect(() => checkPayment(order, fresh)).not.toThrow();
  for (const change of [
    { terms: { ...fresh.terms, price: 26_000_000n } },
    { terms: { ...fresh.terms, inStock: false } },
    { offer: { ...offer, price: 26 } },
    // The legendary odds fell from 5% to 1%: the same code, price and stock is another offer.
    {
      offer: {
        ...offer,
        tiers: [
          { ...offer.tiers[0], odds: 0.99 },
          { ...offer.tiers[1], odds: 0.01 },
        ],
      },
    },
    { offer: { ...offer, tiers: [offer.tiers[0], { ...offer.tiers[1], to: 400 }] } },
    { offer: { ...offer, buybackPct: 80 } },
    { offer: undefined },
    { mint: "OTHER" },
    { swaps: false },
    { wallet: "Ben" },
    { balance: 24_999_999n },
  ] satisfies Partial<Parameters<typeof checkPayment>[1]>[])
    expect(() => checkPayment(order, { ...fresh, ...change })).toThrow();
});

it("a pull that only moves the stock count leaves the offer as it was", () => {
  const pulled = { ...offer, tiers: offer.tiers.map((tier) => ({ ...tier, stock: tier.stock - 1 })) };
  expect(() => checkPayment(order, { ...fresh, offer: pulled })).not.toThrow();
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

it("reads the wallet again for the same payment and keeps whole and shortfall verdicts separate", async () => {
  const { tokenVerdictsRead } = await import("@/lib/data/tokenVerdicts");
  const { newDataClient } = await import("@/lib/data/client");
  const data = newDataClient();
  const query = (whole: boolean) => tokenVerdictsRead(BEN_REPORT.wallet, 25000000n, "en-US", whole);
  const fetchReport = vi.fn(async () => Response.json(BEN_REPORT));
  vi.stubGlobal("fetch", fetchReport);
  try {
    expect(query(false).queryKey).not.toEqual(query(true).queryKey);
    await data.fetchQuery(query(false));
    await data.fetchQuery(query(false));
    expect(fetchReport).toHaveBeenCalledTimes(2);
    expect(data.getQueryData(query(false).queryKey)).toEqual(BEN_REPORT);
  } finally {
    vi.unstubAllGlobals();
    data.clear();
  }
});

it("holds a wallet's unconfirmed swap against every checkout, until the chain says how it ended", async () => {
  const { walletSwap } = await import("@/lib/checkout/inputPayment");
  const storage = new Map<string, string>();
  const port = {
    setItem: (key: string, value: string) => void storage.set(key, value),
    getItem: (key: string) => storage.get(key) ?? null,
    removeItem: (key: string) => void storage.delete(key),
  };
  const attempt = { signature: "5".repeat(88), lastValidBlockHeight: 55n };
  const chain = { status: async () => undefined, blockHeight: async () => 55n };
  // Ana's $12.20 swap went out from one tab; a second tab, on another checkout, asks before offering its own.
  walletSwap("Ana", port).start(attempt);
  expect(await walletSwap("Ana", port).pending(chain)).toBe(true);
  expect(await walletSwap("Ben", port).pending(chain)).toBe(false);
  expect(await walletSwap("Ana", port).pending({ ...chain, blockHeight: async () => 56n })).toBe(false);
  expect(await walletSwap("Ana", port).pending(chain)).toBe(false);
  walletSwap("Ana", port).start(attempt);
  walletSwap("Ana", port).finish("another signature");
  expect(await walletSwap("Ana", port).pending(chain)).toBe(true);
  walletSwap("Ana", port).finish(attempt.signature);
  expect(await walletSwap("Ana", port).pending(chain)).toBe(false);
});
