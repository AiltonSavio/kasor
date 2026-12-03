export const SIMULATED_TAG = "PRACTICE";

export function simulatedTicketNote(kind: "bet" | "trade", amount: string, devnet = true): string {
  const lead = devnet ? "Practice trade on devnet: no order is placed" : "Practice trade: no order is placed";
  const bet = kind === "bet" ? "a win is not paid out" : "the trade's profit or loss is not paid out";
  return `${lead}. The ${amount} you borrow stays in your wallet and ${bet}.`;
}

export const SIMULATED_RESULT_LINE = "Practice: no order was placed";

export const SIMULATED_POSITION_NOTE =
  "Practice on devnet: no order was placed, and the result is not paid to or taken from your wallet.";

export const WALLET_TRANSFER_TAG = "Paid to your wallet";
