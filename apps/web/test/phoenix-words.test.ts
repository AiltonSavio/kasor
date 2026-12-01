// Ticket 68: what the mainnet ticket says about the trade. The first-trade line is Ailton's approved copy (2026-11-30).
import { describe, expect, it } from "vitest";
import { phoenixLoanLines, phoenixTicketNote } from "../src/lib/phoenixWords";
import { tradeResult } from "../src/lib/receiptText";
import type { SimulatedTrade } from "../src/lib/trade";

describe("phoenixTicketNote", () => {
  it("tells a wallet new to Phoenix about the one-time account, with its dollar value at SOL's price", () => {
    expect(phoenixTicketNote({ status: "missing", solPrice: 71_010_000n })).toEqual({
      title: "First trade on Phoenix.",
      text: "Your trade runs on Phoenix. The first time, Phoenix needs a trading account for your wallet: a one-time 0.0084 SOL (about $0.59). It stays in that account, and Phoenix has no way to give it back today. You won't pay it again.",
    });
  });

  it("leaves the dollar value out when SOL's price is not known", () => {
    expect(phoenixTicketNote({ status: "missing" }).text).toContain("a one-time 0.0084 SOL. It stays");
  });

  it("only names Phoenix for a wallet that already has its account", () => {
    expect(phoenixTicketNote({ status: "activated", solPrice: 71_010_000n })).toEqual({
      text: "Your trade runs on Phoenix.",
    });
    expect(phoenixTicketNote({ status: "registered" })).toEqual({ text: "Your trade runs on Phoenix." });
    expect(phoenixTicketNote({})).toEqual({ text: "Your trade runs on Phoenix." });
  });
});

// Ticket 69: what the Loan says once a real trade is closed, liquidated, or still open with the repay date ahead.
describe("phoenixLoanLines", () => {
  const ana = "9JiF5DRCnwZRXQ5db3SYwwo4Aw6SMxRvWvWmqJ8wu32D";
  const open: SimulatedTrade = {
    simulated: false,
    phoenix: { owner: ana, lots: "126", liquidation: "47600000" },
    card: "BYbbpywfd3AuB98Djq1zqz2rbCHYiLKM6hG84pNoCe1z",
    loanNumber: 3n,
    market: "SOL",
    side: "long",
    leverage: 3,
    collateral: 30_000_000n,
    status: "open",
    requestedAt: 1_000,
    filledAt: 1_000,
    entryPrice: 71_400_000n,
  };
  const closed = (
    phoenix: Partial<NonNullable<SimulatedTrade["phoenix"]>>,
    exitPrice = 72_970_000n,
  ): SimulatedTrade => ({
    ...open,
    status: "closed",
    exitPrice,
    closedAt: 2_000,
    phoenix: { owner: ana, lots: "126", ...phoenix },
  });

  it("while the trade is open: it stays the Player's if the Card is sold at the repay date", () => {
    expect(phoenixLoanLines(open, { owed: 30_300_000n })).toEqual({
      text: "If the Loan is not repaid by then and the Card is sold, your trade stays open on Phoenix and stays yours.",
      action: "Close trade",
    });
  });

  it("after Close trade: what came back to the wallet", () => {
    expect(
      phoenixLoanLines(closed({ returned: "34120000" }), { owed: 30_300_000n, balance: 34_120_000n }),
    ).toEqual({
      text: "$34.12 came back to your wallet.",
    });
  });

  it("after Close trade with less in the wallet than the Loan: how much is missing", () => {
    expect(
      phoenixLoanLines(closed({ returned: "21500000" }), { owed: 30_300_000n, balance: 21_500_000n }),
    ).toEqual({
      text: "$21.50 came back to your wallet. Repaying needs $30.30: add $8.80 of USDC, or sell the Card.",
    });
  });

  it("a trade closed with its USDC still on Phoenix offers to move it", () => {
    expect(phoenixLoanLines(closed({ left: "34120000" }), { owed: 30_300_000n })).toEqual({
      text: "Your trade is closed. $34.12 of it is still on Phoenix.",
      action: "Move $34.12 to your wallet",
    });
  });

  it("review fix: a close Phoenix did not show in time leaves its USDC to move, amount not known yet", () => {
    expect(phoenixLoanLines(closed({ close: "close-signature" }), { owed: 30_300_000n })).toEqual({
      text: "Your trade is closed. Its USDC is still on Phoenix.",
      action: "Move it to your wallet",
    });
  });

  it("review fix: after a move that may have landed, it says to check the wallet before moving again", () => {
    const unsure = closed({ close: "close-signature", sent: { amount: "34120000", at: 1 } });
    expect(phoenixLoanLines(unsure, { owed: 30_300_000n })).toEqual({
      text: "Your trade is closed. Its USDC may already be in your wallet: check it before moving it again.",
      action: "Move it to your wallet",
    });
  });

  it("a trade closed on Phoenix itself, with nothing of it left there, needs nothing", () => {
    expect(phoenixLoanLines(closed({}), { owed: 30_300_000n })).toEqual({
      text: "Your trade is closed on Phoenix.",
    });
  });

  it("a liquidated trade: one plain sentence, and nothing to close", () => {
    expect(
      phoenixLoanLines(closed({ liquidated: true, returned: "0" }, 47_550_000n), { owed: 30_300_000n }),
    ).toEqual({
      text: "Phoenix liquidated your position when SOL reached $47.55, so there is nothing left to close.",
    });
  });

  it("once the Loan has closed (the Card sold at the repay date), an open trade is still the Player's", () => {
    expect(phoenixLoanLines(open, {})).toEqual({
      text: "Your trade is still open on Phoenix, and it is yours.",
      action: "Close trade",
    });
    expect(phoenixLoanLines(closed({ returned: "21500000" }), { balance: 21_500_000n })).toEqual({
      text: "$21.50 came back to your wallet.",
    });
  });

  it("says nothing for a practice trade", () => {
    expect(
      phoenixLoanLines({ ...open, simulated: true, phoenix: undefined }, { owed: 30_300_000n }),
    ).toBeUndefined();
  });
});

describe("tradeResult: a real trade's result is what came back", () => {
  it("is what reached the wallet less what was put in, fees and all", () => {
    const trade: SimulatedTrade = {
      simulated: false,
      phoenix: { owner: "9JiF5DRCnwZRXQ5db3SYwwo4Aw6SMxRvWvWmqJ8wu32D", returned: "34120000" },
      card: "BYbbpywfd3AuB98Djq1zqz2rbCHYiLKM6hG84pNoCe1z",
      loanNumber: 3n,
      market: "SOL",
      side: "long",
      leverage: 3,
      collateral: 30_000_000n,
      status: "closed",
      requestedAt: 1_000,
      entryPrice: 71_400_000n,
      exitPrice: 72_970_000n,
    };
    expect(tradeResult(trade)).toBe(4_120_000n);
    expect(
      tradeResult({
        ...trade,
        phoenix: { owner: trade.phoenix?.owner ?? "", liquidated: true, returned: "0" },
      }),
    ).toBe(-30_000_000n);
  });
});
