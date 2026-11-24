import type { AttestResult } from "@/server/attestor";

const ALLOWANCE =
  "Collector Crypt cannot buy this Card back through our route right now, so we cannot lend against it. Keep and Sell still work, and you can take the Card back.";
const TEST_LIST =
  "Borrowing is open to a small test group right now and this wallet is not in it yet. Keep and Sell still work, and you can take the Card back.";

/** Refusals that say this Card or wallet cannot borrow at all: the ticket offers no amount for them. */
const CANNOT_BORROW = new Set([
  "buyback-allowance-too-low",
  "buyback-allowance-unavailable",
  "wallet-not-allowed",
  "wallet-not-on-test-list",
  "not-on-allowlist",
  "no-buyback",
  "window-ended",
  "window-too-far",
  "too-little-time-left",
]);

/** True when a smaller amount cannot help: the Card or the wallet is not borrowable right now. */
export const cannotBorrowReason = (reason: string): boolean => CANNOT_BORROW.has(reason);

const PLAIN: Record<string, string> = {
  "attestor-not-configured":
    "Borrowing is not switched on on this server. Your Card is safe in its Custody; you can take it back.",
  "invalid-request": "Something in the request was not right. Go back and try again.",
  "not-the-configured-attestor":
    "Borrowing is being updated right now. Your Card is safe in its Custody; try again in a few minutes, or take it back.",
  "below-smallest-draw": "That amount is below the smallest amount you can borrow. Choose a larger amount.",
  "above-share-limit": "That amount is more than the Card allows. Go back and choose a smaller amount.",
  "above-loan-cap": "That amount is above the largest single loan. Go back and choose a smaller amount.",
  "above-total-cap": "The pool is close to its limit right now. Try a smaller amount, or come back later.",
  "above-forfeited-unpaid":
    "The pool is close to its limit right now. Try a smaller amount, or come back later.",
  "pool-full": "The pool is close to its limit right now. Try a smaller amount, or come back later.",
  "buyback-allowance-too-low": ALLOWANCE,
  "buyback-allowance-unavailable": ALLOWANCE,
  "wallet-not-allowed": TEST_LIST,
  "wallet-not-on-test-list": TEST_LIST,
  "not-on-allowlist": TEST_LIST,
  "collector-crypt-unreachable": "We could not reach Collector Crypt. Try again in a moment.",
  "chain-unreachable": "We could not reach the Solana network. Try again in a moment.",
  "loan-not-found": "We could not find the deposit for this Card. Reload the page and try again.",
  "loan-already-drawn": "Money was already borrowed against this Card. Open its Loan instead.",
  "not-the-loans-player": "This Card was deposited by a different wallet. Connect that wallet to continue.",
  paused: "New borrowing is paused right now. Your Card is safe; you can take it back or try again later.",
  "card-not-in-custody": "The Card is not in its Custody yet. Wait a moment and try again, or reload.",
  "player-usdc-account-missing": "Your wallet has no USDC account yet. Get some USDC first, then try again.",
  "no-buyback":
    "Collector Crypt no longer offers a buyback for this Card, so it cannot be borrowed against. You can take it back.",
  "quote-expired": "Collector Crypt's price offer expired. Press Borrow again to get a fresh one.",
  "quote-does-not-match":
    "Collector Crypt's offer did not match this Card. Press Borrow again to get a fresh one.",
  "window-ended":
    "The buyback window for this Card has ended, so it cannot be borrowed against. You can take it back.",
  "window-too-far":
    "Collector Crypt's buyback window for this Card looks wrong, so we will not lend against it. You can take the Card back.",
  "too-little-time-left":
    "Too little time is left on this Card's buyback to borrow against it safely. You can take it back.",
};

/** One plain sentence for the Player; an unknown reason keeps the service's own message. */
export function plainAttestMessage(failure: Extract<AttestResult, { ok: false }>): string {
  return PLAIN[failure.reason] ?? failure.message;
}
