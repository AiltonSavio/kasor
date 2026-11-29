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
 * or loss in USDC base units from the position's own figures, or null when there is none yet. A `simulated` bet (the sandbox's) never
 * says money moved: its win is a figure, not a payment, and its loss took nothing.
 */
export function describeBet(
  state: BetState,
  pnl: bigint | null,
  opts: {
    simulated?: boolean;
    /** False once the bet's Loan is closed (repaid, or the Card sold): nothing is left to repay, so nothing says to. */
    loanOpen?: boolean;
  } = {},
): BetWords {
  const simulated = opts.simulated ?? false;
  const loanOpen = opts.loanOpen ?? true;
  const keep = loanOpen ? " You can still repay and keep the Card." : "";
  switch (state.kind) {
    case "placing":
      return { label: "Placing your bet", line: "This takes a moment." };
    case "unfilled":
      return {
        label: "Waiting for the order to fill",
        // a simulated bet holds no money: the stake never left the wallet
        line: simulated
          ? "Your bet is placed and has not filled yet."
          : "Your bet is placed and has not filled yet. The money is held for it, not lost.",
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
      if (simulated) {
        return {
          label: "You won",
          line:
            state.claim === "claimed"
              ? "This was a practice bet. Nothing was paid to your wallet."
              : state.claim === "claim-needed"
                ? "This was a practice bet. Claiming records it; nothing is paid to your wallet."
                : "The result is in. This was a practice bet; nothing is paid to your wallet.",
          big: big(pnl),
        };
      }
      return {
        label: "You won",
        line:
          state.claim === "claim-needed"
            ? loanOpen
              ? "Claim your winnings, then repay."
              : "Claim your winnings."
            : state.claim === "waiting"
              ? "The result is in. Your winnings can be claimed soon."
              : "Your winnings are paid to your wallet.",
        big: big(pnl),
      };
    case "lost":
      return {
        label: "You lost",
        line: simulated
          ? `The bet lost. It was a practice bet, so nothing was taken from your wallet.${keep}`
          : `The bet lost, so there is no payout.${keep}`,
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
 * into a cost. On a receipt that also names a real payment (a Card's sale, a Collect), a `simulated` bet says in so many words that
 * its win was not paid, so the two are never read as one sum.
 */
export function receiptBetLine(
  state: BetState,
  formatUsd: (micro: bigint) => string,
  simulated = false,
): string {
  switch (state.kind) {
    case "placing":
    case "unfilled":
    case "partly-filled":
    case "open":
      return "Your bet is still open. Its result is not in yet.";
    case "awaiting-result":
      return "Your bet is waiting for the result.";
    case "won":
      if (simulated)
        return `Your practice bet won ${formatUsd(state.payoutMicro)}. It is not paid to your wallet.`;
      return state.claim === "claimed"
        ? `Your bet won ${formatUsd(state.payoutMicro)}, paid to your wallet.`
        : state.claim === "claim-needed"
          ? `Your bet won ${formatUsd(state.payoutMicro)}. Your winnings are ready to claim.`
          : `Your bet won ${formatUsd(state.payoutMicro)}. Your winnings can be claimed soon.`;
    case "lost":
      return simulated
        ? "Your practice bet lost. Nothing was taken from your wallet."
        : "Your bet lost, so there is no payout.";
    case "cancelled":
      return "The market was cancelled and your stake is returned.";
    case "failed":
      return "The bet was not placed.";
  }
}

/** The claim button: a real claim names the money it moves; a practice one says it is practice. */
export function claimLabel(payout: string, simulated: boolean): string {
  return simulated ? `Claim ${payout} (practice)` : `Claim ${payout}`;
}

/** One or two words for a bet's state, for its row in Your Cards. */
export function betStatusWord(state: BetState): string {
  switch (state.kind) {
    case "placing":
    case "unfilled":
      return "Filling";
    case "partly-filled":
    case "open":
      return "Open";
    case "awaiting-result":
      return "Awaiting result";
    case "won":
      return state.claim === "claimed" ? "Won" : state.claim === "claim-needed" ? "Won · claim" : "Won";
    case "lost":
      return "Lost";
    case "cancelled":
      return "Cancelled";
    case "failed":
      return "Not placed";
  }
}

/** A bet nothing more will happen to: lost, cancelled, never placed, or won and claimed. */
export function betIsOver(state: BetState): boolean {
  return (
    state.kind === "lost" ||
    state.kind === "cancelled" ||
    state.kind === "failed" ||
    (state.kind === "won" && state.claim === "claimed")
  );
}
