/**
 * On devnet the trade or bet a Loan pays for is simulated: it is followed at the real market's price and result, but no order
 * exists, the borrowed USDC stays in the Player's wallet, and a win is a figure on screen, not money. The Loan, its repayment,
 * the Card's sale and Collect are real devnet transactions. Every screen that names a simulated result says so in these words,
 * so a Player never reads a simulated win as a payment.
 */
export const SIMULATED_TAG = "Simulated";

/** Under the ticket's figures, before the Player commits. */
export function simulatedTicketNote(kind: "bet" | "trade", amount: string): string {
  return kind === "bet"
    ? `Simulated on devnet: the ${amount} you borrow stays in your wallet and a win is not paid out.`
    : `Simulated on devnet: the ${amount} you borrow stays in your wallet and the trade's profit or loss is not paid out.`;
}

/** On the live Card, beside a simulated position. */
export const SIMULATED_POSITION_NOTE =
  "Simulated on devnet: no order was placed, and the result is not paid to or taken from your wallet.";

/** What a real transfer says for itself, so the two read apart on one receipt. */
export const WALLET_TRANSFER_TAG = "Paid to your wallet";
