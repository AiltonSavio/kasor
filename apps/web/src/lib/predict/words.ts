import { pnlText } from "../position";
import type { BetState } from "./state";

export type BetWords = {
  label: string;
  line: string;
  big?: { label: string; text: string; tone: "profit" | "loss" | "neutral" };
};

function big(pnl: bigint | null): BetWords["big"] {
  if (pnl === null) return undefined;
  const t = pnlText(pnl);
  return { label: t.word, text: t.amount, tone: t.state === "flat" ? "neutral" : t.state };
}

export function describeBet(
  state: BetState,
  pnl: bigint | null,
  opts: {
    simulated?: boolean;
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

export function receiptBetResult(
  state: BetState,
  formatUsd: (micro: bigint) => string,
  simulated = false,
): { value: string; detail?: string; tone?: "profit" | "loss" } {
  switch (state.kind) {
    case "won": {
      if (simulated) return { value: `Won ${formatUsd(state.payoutMicro)} (practice)`, tone: "profit" };
      const value = `Won · ${formatUsd(state.payoutMicro)}`;
      const detail =
        state.claim === "claimed"
          ? "Paid to your wallet"
          : state.claim === "claim-needed"
            ? "Ready to claim"
            : "Can be claimed soon";
      return { value, detail, tone: "profit" };
    }
    case "lost":
      return { value: "Lost", tone: "loss" };
    case "cancelled":
      return { value: "Cancelled", detail: "Your stake is returned" };
    case "failed":
      return { value: "Not placed" };
    case "awaiting-result":
      return { value: "Waiting for the result" };
    case "placing":
    case "unfilled":
    case "partly-filled":
    case "open":
      return { value: "Still open" };
  }
}

export function claimLabel(payout: string, simulated: boolean): string {
  return simulated ? `Claim ${payout} (practice)` : `Claim ${payout}`;
}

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

export function betIsOver(state: BetState): boolean {
  return (
    state.kind === "lost" ||
    state.kind === "cancelled" ||
    state.kind === "failed" ||
    (state.kind === "won" && state.claim === "claimed")
  );
}
