// Phone test 2026-11-26, defect 1: a Card reused for a second Loan showed the first Loan's SOL Long. Trades, bets and Loan receipts
// were remembered per Card; they are remembered per Loan (the Card and its Loan number).
import { beforeEach, describe, expect, it } from "vitest";
import { lastLoan } from "../src/lib/loanRef";
import { loadBet, type StoredBet, saveBet } from "../src/lib/predict/store";
import { loadLoanReceipt, saveLoanReceipt } from "../src/lib/receipts";
import { closeTrade, loadTrade, openSimulatedTrade, saveTrade } from "../src/lib/trade";

const memory = new Map<string, string>();
beforeEach(() => {
  memory.clear();
  (globalThis as { localStorage?: unknown }).localStorage = {
    getItem: (k: string) => memory.get(k) ?? null,
    setItem: (k: string, v: string) => memory.set(k, v),
    removeItem: (k: string) => memory.delete(k),
    get length() {
      return memory.size;
    },
    key: (i: number) => [...memory.keys()][i] ?? null,
  };
});

const card = "Chopper1111111111111111111111111111111111111";
const first = { card, loanNumber: 41n };
const second = { card, loanNumber: 57n };
const SIG = "5a4nxtxkEYzMTBGsYobk5UjYv79njWWPPqSwNBE2YLkDJjSRhzeFxwmB2F7cBELaF7FojpE649WuedZWAV8bpgrW";

const longOn = (ref: typeof first) =>
  openSimulatedTrade({
    card,
    loanNumber: ref.loanNumber,
    market: "SOL",
    side: "long",
    leverage: 3,
    collateral: 10_000_000n,
    entryPrice: 71_480_000n,
    now: Number(ref.loanNumber) * 1_000_000,
  });
const betOn = (ref: typeof first): StoredBet => ({
  kind: "failed",
  card,
  loanNumber: ref.loanNumber,
  owner: "D3nV",
  message: "x",
});

describe("a Card reused for a second Loan", () => {
  it("the second Loan finds its own bet and not the first Loan's trade", () => {
    saveTrade(closeTrade(longOn(first), 71_000_000n, 2));
    saveBet(betOn(second));
    expect(loadTrade(second)).toBeUndefined();
    expect(loadBet(second)?.loanNumber).toBe(57n);
    expect(loadTrade(first)?.status).toBe("closed");
    expect(loadBet(first)).toBeUndefined();
  });

  it("the Card's last Loan is the one a closed Card's screen describes", () => {
    saveTrade(longOn(first));
    saveBet(betOn(second));
    expect(lastLoan(card)).toEqual({ card, loanNumber: second.loanNumber });
  });

  it("Loan receipts are per Loan too", () => {
    saveLoanReceipt(first, "repay", SIG, "devnet");
    expect(loadLoanReceipt(second, "repay")).toBeUndefined();
    expect(loadLoanReceipt(first, "repay")?.signature).toBe(SIG);
  });
});
