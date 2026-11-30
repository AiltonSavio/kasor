/**
 * A Prediction on the pm-AMM venue is never practice: its swap is a real transaction on every network, and nothing here applies
 * to it.
 *
 * On devnet the trade or bet a Loan pays for is practice: it is followed at the real market's price and result, but no order
 * exists, the borrowed USDC stays in the Player's wallet, and a win is a figure on screen, not money. The Loan, its repayment,
 * the Card's sale and Collect are real devnet transactions. Every screen that names a practice result says so in these words,
 * so a Player never reads a practice win as a payment. The code keeps `simulated` for the same thing; a Player never reads it.
 */
export const SIMULATED_TAG = "PRACTICE";

/**
 * Under the ticket's figures, before the Player commits. A bet is practice on devnet only (on mainnet it is a real order); a
 * trade is practice on every network in this version, so its note does not name one where it is not devnet's doing.
 */
export function simulatedTicketNote(kind: "bet" | "trade", amount: string, devnet = true): string {
  const lead = devnet ? "Practice trade on devnet: no order is placed" : "Practice trade: no order is placed";
  const bet = kind === "bet" ? "a win is not paid out" : "the trade's profit or loss is not paid out";
  return `${lead}. The ${amount} you borrow stays in your wallet and ${bet}.`;
}

/** Under the result of a bet or trade that was just placed, on the wait's last screen. */
export const SIMULATED_RESULT_LINE = "Practice: no order was placed";

/** On the live Card, beside a practice position. */
export const SIMULATED_POSITION_NOTE =
  "Practice on devnet: no order was placed, and the result is not paid to or taken from your wallet.";

/** What a real transfer says for itself, so the two read apart on one receipt. */
export const WALLET_TRANSFER_TAG = "Paid to your wallet";
