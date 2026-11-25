import { pnlText } from "../position";
import type { BetState } from "./state";

export type BetWords = {
  /** The headline of the state. */
  label: string;
  /** One sentence under it. */
  line: string;
  /** The big number, when there is one: profit or loss so far, or at the end. */
  big?: { label: string; text: string; tone: "profit" | "loss" | "neutral" };
};

function big(pnl: bigint | null): BetWords["big"] {
  if (pnl === null) return undefined;
  const t = pnlText(pnl);
  return { label: t.word, text: t.amount, tone: t.state === "flat" ? "neutral" : t.state };
}

/**
 * What the live Card says about a bet in each state, in the Player's words: no venue and no mechanism is named. `pnl` is the profit
 * or loss in USDC base units from the position's own figures, or null when there is none yet.
 */
export function describeBet(state: BetState, pnl: bigint | null): BetWords {
  switch (state.kind) {
    case "placing":
      return { label: "Placing your bet", line: "This takes a moment." };
    case "unfilled":
      return {
        label: "Waiting for the order to fill",
        line: "Your bet is placed and has not filled yet. The money is held for it, not lost.",
      };
    case "partly-filled":
      return {
        label: "Partly filled",
        line: "Part of your bet has filled; the rest is still waiting.",
        big: big(pnl),
      };
    case "failed":
      return {
        label: "The bet was not placed",
        line: "The USDC you borrowed is in your wallet. You can repay it or give up the Card.",
      };
    case "open":
      return { label: "Open", line: "Your bet is open until the market closes.", big: big(pnl) };
    case "awaiting-result":
      return {
        label: "Waiting for the result",
        line: "The market has closed. The result is not in yet.",
        big: big(pnl),
      };
    case "won":
      return {
        label: "You won",
        line:
          state.claim === "claim-needed"
            ? "Claim your winnings, then repay."
            : state.claim === "waiting"
              ? "The result is in. Your winnings can be claimed soon."
              : "Your winnings are paid to your wallet.",
        big: big(pnl),
      };
    case "lost":
      return {
        label: "You lost",
        line: "The bet lost, so there is no payout. You can still repay and keep the Card.",
        big: big(pnl),
      };
    case "cancelled":
      return {
        label: "Market cancelled",
        line: "The market was cancelled and your stake is returned.",
        big: big(pnl),
      };
  }
}

/**
 * What a receipt says about a bet, as its own line, in what is known and nothing more: a result that is not in yet is never turned
 * into a cost. `payout` is what a won bet pays, when the state has one.
 */
export function receiptBetLine(state: BetState, formatUsd: (micro: bigint) => string): string {
  switch (state.kind) {
    case "placing":
    case "unfilled":
    case "partly-filled":
    case "open":
      return "Your bet is still open. Its result is not in yet.";
    case "awaiting-result":
      return "Your bet is waiting for the result.";
    case "won":
      return state.claim === "claimed"
        ? `Your bet won ${formatUsd(state.payoutMicro)}, paid to your wallet.`
        : state.claim === "claim-needed"
          ? `Your bet won ${formatUsd(state.payoutMicro)}. Your winnings are ready to claim.`
          : `Your bet won ${formatUsd(state.payoutMicro)}. Your winnings can be claimed soon.`;
    case "lost":
      return "Your bet lost, so there is no payout.";
    case "cancelled":
      return "The market was cancelled and your stake is returned.";
    case "failed":
      return "The bet was not placed.";
  }
}
