import { describe, expect, it, vi } from "vitest";
import { closesCountdown, offeredOnLoan, placeDirectBet, quickBets } from "../src/lib/pm/bets";
import type { Market } from "../src/lib/pm/market";
import { gapSecondsFor, pmGapSecondsFor } from "../src/lib/predict/switches";

const at = (end: number): Market => ({
  market: `m${end}`,
  creator: "c",
  mint: "u",
  title: "t",
  start: 0,
  end,
  last: 0,
  liquidity: 1,
  yes: 1,
  no: 1,
  winner: 0,
});

describe("quick bets of $5, $10 and $15", () => {
  const usdc = (n: number) => BigInt(n) * 1_000_000n;
  it("set exact amounts and are all usable inside the range", () => {
    const picks = quickBets({ min: usdc(1), max: usdc(20) }, usdc(10));
    expect(picks.map((p) => [p.label, p.amount, p.disabled, p.selected])).toEqual([
      ["$5", usdc(5), false, false],
      ["$10", usdc(10), false, true],
      ["$15", usdc(15), false, false],
      ["Max", usdc(20), false, false],
    ]);
  });
  it("Max is the top of the range, and is the selected one when the amount is that", () => {
    const picks = quickBets({ min: usdc(1), max: usdc(12) }, usdc(12));
    expect(picks.at(-1)).toEqual({ label: "Max", amount: usdc(12), disabled: false, selected: true });
  });
  it("Max is off with no range", () => {
    expect(quickBets(undefined, undefined).at(-1)?.disabled).toBe(true);
  });
  it("disable what the Card does not allow, above or below", () => {
    const picks = quickBets({ min: usdc(6), max: usdc(12) }, undefined);
    expect(picks.map((p) => p.disabled)).toEqual([true, false, true, false]);
  });
  it("disable everything when there is no range", () => {
    expect(quickBets(undefined, undefined).every((p) => p.disabled)).toBe(true);
  });
});

describe("which markets a Loan may offer", () => {
  it("mainnet needs the market to close 6 hours before the Deadline", () => {
    expect(offeredOnLoan(at(1000), 1000n + 21600n, "mainnet")).toBe(true);
    expect(offeredOnLoan(at(1001), 1000n + 21600n, "mainnet")).toBe(false);
  });
  it("devnet keeps every market, even one that closes after the Deadline", () => {
    expect(offeredOnLoan(at(5000), 100n, "devnet")).toBe(true);
  });
  it("without a Loan nothing is held back", () => {
    expect(offeredOnLoan(at(5000), undefined, "mainnet")).toBe(true);
  });
  it("the mainnet gap for these markets is 6 hours and the listed switch is untouched", () => {
    expect(pmGapSecondsFor("mainnet")).toBe(21600n);
    expect(pmGapSecondsFor("devnet")).toBe(0n);
    expect(gapSecondsFor("mainnet")).toBe(86400n);
  });
});

describe("the countdown to close", () => {
  it.each([
    [0, "Closed"],
    [-5, "Closed"],
    [45, "45s"],
    [125, "2m 05s"],
    [3 * 3600 + 12 * 60 + 9, "3h 12m"],
    [26 * 3600 + 5 * 60, "1d 2h"],
  ])("%i seconds left reads %s", (left, text) => {
    expect(closesCountdown(1000 + left, 1000)).toBe(text);
  });
});

describe("a wallet's own bet", () => {
  const pick = { market: "m", side: "yes" as const, minimum: 900_000, title: "t", end: 9 };
  it("builds the order for the wallet, signs it once, and returns the confirmed signature", async () => {
    const sign = vi.fn(async (_order: unknown) => ({ bytes: new Uint8Array([1]), lastValid: 7n }));
    const send = vi.fn(async () => "sig1");
    const result = await placeDirectBet("owner", pick, 5_000_000n, { sign, send });
    expect(result).toEqual({ placed: true, signature: "sig1" });
    expect(sign.mock.calls[0]?.[0]).toEqual({
      kind: "buy",
      market: "m",
      side: "yes",
      owner: "owner",
      amount: 5_000_000,
      minimum: 900_000,
    });
    expect(send).toHaveBeenCalledWith({ bytes: new Uint8Array([1]), lastValid: 7n });
  });
  it("reports a declined signature as not placed and not possibly landed", async () => {
    const result = await placeDirectBet("owner", pick, 5_000_000n, {
      sign: async () => {
        throw new Error("declined");
      },
      send: async () => "x",
    });
    expect(result).toEqual({ placed: false, maybe: false });
  });
});
