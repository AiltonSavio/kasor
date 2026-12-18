import { readdirSync, readFileSync } from "node:fs";
import { expect, it, vi } from "vitest";
import {
  BALANCE_CHANGED,
  CHANGED,
  checkPayment,
  checkSwapCovers,
  freshQuoteStep,
  payableInput,
  SPEND_REVIEW_PCT,
} from "@/lib/checkout/payment";
import { SWAP_RULES, type SwapQuote, SwapRefused, SwapShort } from "@/lib/tokenSwap";
import { BEN_REPORT } from "./fixtures/token-pay";

const offer = { code: "pokemon_25", price: 25 } as const;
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

it("stops an old approval after a price, stock, wallet, network or USDC change", () => {
  expect(() => checkPayment(order, fresh)).not.toThrow();
  for (const change of [
    { terms: { ...fresh.terms, price: 26_000_000n } },
    { terms: { ...fresh.terms, inStock: false } },
    { offer: { ...offer, price: 26 } },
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

// Ben pressed on a quote that spends 200 units of his token for the 12.20 USDC gap. The price moves before the press.
const shownQuote = { mode: "ExactOut", spendMax: 200n, receiveMin: 12_200_000n, impact: 0, raw: {} } as const;
const NEED = 12_200_000n;
const step = (fresh: Partial<SwapQuote>, held = 1_000n) =>
  freshQuoteStep(shownQuote, { ...shownQuote, ...fresh }, { need: NEED, held });

it.each([
  ["the same", {}],
  ["one unit more", { spendMax: 201n }],
  ["one unit less", { spendMax: 199n }],
  ["1% more", { spendMax: 202n }],
  ["3% more, the limit", { spendMax: 206n }],
  ["much less", { spendMax: 120n }],
  ["more USDC back", { receiveMin: 12_200_001n }],
  ["another price impact", { impact: 0.012 }],
  ["the other swap mode", { mode: "ExactIn" as const, receiveMin: 12_300_000n }],
])("a fresh quote that is still sound goes straight to the wallet: %s", (_, fresh) => {
  expect(step(fresh)).toBe("wallet");
});

it("a fresh quote that spends over 3% more of the token is shown again before the wallet is asked", () => {
  expect(SPEND_REVIEW_PCT).toBe(3n);
  expect(step({ spendMax: 207n })).toBe("review");
  expect(step({ spendMax: 400n })).toBe("review");
});

// The sheet showed an exact-in sale: 206 units for at least 12.44 USDC. At the press an exact-out route spends 212
// for 12.20: under 3% more of the token, but each USDC costs 5% more.
it("a fresh quote at a price over 3% worse is shown again, even when it spends about the same", () => {
  const exactIn = { ...shownQuote, mode: "ExactIn", spendMax: 206n, receiveMin: 12_440_000n } as const;
  const wallet = { need: NEED, held: 1_000n };
  expect(freshQuoteStep(exactIn, { ...shownQuote, spendMax: 212n }, wallet)).toBe("review");
  expect(freshQuoteStep(exactIn, { ...shownQuote, spendMax: 206n }, wallet)).toBe("wallet");
  // The same sale paying less: the spend is unchanged and the price fell 2%, then 4%.
  expect(freshQuoteStep(exactIn, { ...exactIn, receiveMin: 12_200_000n }, wallet)).toBe("wallet");
  const paidMore = { ...exactIn, receiveMin: 12_700_000n };
  expect(freshQuoteStep(paidMore, { ...exactIn, receiveMin: 12_200_000n }, wallet)).toBe("review");
});

it("a signed swap is sent only while it still pays for the Pack and USDC alone does not", () => {
  const due = 25_000_000n;
  expect(() => checkSwapCovers(due, 12_800_000n, 12_200_000n)).not.toThrow();
  expect(() => checkSwapCovers(due, 12_900_000n, 12_200_000n)).not.toThrow();
  expect(() => checkSwapCovers(due, 12_799_999n, 12_200_000n)).toThrow(BALANCE_CHANGED);
  expect(() => checkSwapCovers(due, due, 12_200_000n)).toThrow(BALANCE_CHANGED);
});

it("a fresh quote that is not sound names its one reason", () => {
  expect(() => step({ receiveMin: NEED - 1n })).toThrow(SwapRefused);
  expect(() => step({ receiveMin: NEED - 1n })).toThrow("does not cover");
  expect(() => step({ spendMax: 201n }, 200n)).toThrow(SwapShort);
  expect(() => step({ impact: SWAP_RULES.maxImpact + 0.001 })).toThrow("move its price");
  expect(() => step({ impact: Number.NaN })).toThrow(SwapRefused);
});

it("the token is judged as the wallet holds it now, not against what the sheet showed", () => {
  const [sol, troll, xora] = BEN_REPORT.tokens;
  if (!sol || !troll || !xora) throw new Error("Ben holds three tokens");
  const now = (change: Partial<typeof BEN_REPORT>) => ({ ...BEN_REPORT, ...change });
  expect(payableInput(BEN_REPORT, sol.mint, BEN_REPORT)).toBe(sol);
  // A smaller holding, another verdict that still pays and a moved USDC gap are all for the fresh quote to settle.
  const moved = { ...sol, amount: "1", verdict: "thin-market" as const };
  expect(payableInput(BEN_REPORT, sol.mint, now({ short: "12500000", tokens: [moved] }))).toBe(moved);
  expect(() => payableInput(BEN_REPORT, sol.mint, now({ tokens: [] }))).toThrow("no longer holds SOL");
  expect(() => payableInput(BEN_REPORT, xora.mint, BEN_REPORT)).toThrow(xora.reason);
  for (const change of [{ wallet: "Ana" }, { due: "26000000" }]) {
    expect(() => payableInput(BEN_REPORT, sol.mint, now(change))).toThrow(CHANGED);
    expect(() => payableInput(BEN_REPORT, sol.mint, now(change))).not.toThrow(SwapRefused);
  }
});

// Ailton, 2026-12-18: a payment must go ahead on the new quote. A small token's price moves between the sheet and the
// press almost every time, so comparing the two quotes for equality made nearly every payment fail.
it("no code compares a fresh swap quote for equality with the one shown", () => {
  const FIELD = "(spendMax|receiveMin|impact)";
  // Within one condition: no statement end, block or `&&`/`||` between the two fields, whatever the line breaks.
  const equality = new RegExp(`${FIELD}\\b[^;{}&|]*[!=]==[^;{}&|]*\\b${FIELD}\\b`, "g");
  const files = readdirSync("src", { recursive: true, encoding: "utf8" }).filter((f) => /\.tsx?$/.test(f));
  const found = files.flatMap((file) =>
    [...readFileSync(`src/${file}`, "utf8").replace(/\s+/g, " ").matchAll(equality)].map(
      (m) => `${file}: ${m[0]}`,
    ),
  );
  expect(found, "judge a fresh quote with freshQuoteStep in lib/checkout/payment.ts").toEqual([]);
});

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
