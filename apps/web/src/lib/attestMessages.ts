import type { AttestResult } from "@/server/attestor";
import { limitSentence } from "./waitWords";

const POOL_FULL = "The pool is close to its limit right now. Try a smaller amount, or come back later.";
const ALLOWANCE =
  "Collector Crypt cannot buy this Card back through our route right now, so we cannot lend against it.";
const TEST_LIST = "Borrowing is open to a small test group right now and this wallet is not in it yet.";

const CANNOT_BORROW = new Set([
  "buyback-allowance-too-low",
  "buyback-allowance-unavailable",
  "player-not-allowed",
  "treasury-not-set",
  "no-buyback",
  "window-ended",
  "window-too-far",
  "too-little-time-left",
  "unsupported-standard",
  "pnft-not-enabled",
  "legacy-not-enabled",
  "compressed-not-enabled",
  "card-not-a-pnft",
  "card-not-a-legacy-nft",
  "card-not-collector-crypts",
  "card-encumbered",
  "card-not-held",
  "quote-memo-too-long",
  "rule-set-not-allowed",
  "rule-set-revision-unreviewed",
]);

export const TERMS_CHANGED = new Set(["deadline-below-min", "fee-above-max"]);

export const cannotBorrowReason = (reason: string): boolean => CANNOT_BORROW.has(reason);

const NOT_IN_ONE =
  "This bet cannot go in one approval with the borrow right now, so nothing was borrowed. Pick another market, or borrow for a perp.";

export const PLAIN: Record<string, string> = {
  "attestor-not-configured": "Borrowing is not switched on on this server.",
  "invalid-request": "Something in the request was not right. Go back and try again.",
  "not-the-configured-attestor": "Borrowing is being updated right now. Try again in a few minutes.",
  "below-smallest-draw": "That amount is below the smallest amount you can borrow. Choose a larger amount.",
  "above-share-limit": "That amount is more than the Card allows. Go back and choose a smaller amount.",
  "above-loan-cap": "That amount is above the largest single loan. Go back and choose a smaller amount.",
  "above-total-cap": POOL_FULL,
  "above-total-cap-forfeited-principal": POOL_FULL,
  "above-pool-funds":
    "The pool does not have that much to lend right now. Try a smaller amount, or come back later.",
  "buyback-allowance-too-low": ALLOWANCE,
  "buyback-allowance-unavailable": ALLOWANCE,
  "player-not-allowed": TEST_LIST,
  "treasury-not-set": "Borrowing is not open yet.",
  "collector-crypt-busy": "Collector Crypt is busy right now. Try again in a minute.",
  "deadline-below-min":
    "The Deadline would be earlier than the one you were shown, so nothing was borrowed. Press Continue to see the new one before you borrow.",
  "fee-above-max":
    "The fee would be higher than the one you were shown, so nothing was borrowed. Press Continue to see the new one before you borrow.",
  "terms-version-unsupported": "The terms changed while you were here. Reload the page and try again.",
  "draw-too-large":
    "This Card's offer is too long to send in one step, so it cannot be borrowed against right now.",
  "email-unavailable": "Emails are not switched on right now. Leave the email out and borrow again.",
  "email-store-unavailable":
    "We could not keep your email just now. Leave it out and borrow again, or try in a minute.",
  "rate-limited": limitSentence(undefined),
  "bad-request": "Something in the request was not right. Go back and try again.",
  "collector-crypt-unreachable": "We could not reach Collector Crypt. Try again in a moment.",
  "chain-unreachable": "We could not reach the Solana network. Try again in a moment.",
  "attestor-unreachable": "We could not prepare your loan just now.",
  "loan-not-found": "We could not find the deposit for this Card. Reload the page and try again.",
  "loan-already-drawn": "Money was already borrowed against this Card. Open its Loan instead.",
  "not-the-loans-player": "This Card was deposited by a different wallet. Connect that wallet to continue.",
  paused: "New borrowing is paused right now. Try again later.",
  "card-not-in-custody": "The Card is not in its Custody yet. Wait a moment and try again, or reload.",
  "player-usdc-account-missing": "Your wallet has no USDC account yet. Get some USDC first, then try again.",
  "no-buyback": "Collector Crypt no longer offers a buyback for this Card, so it cannot be borrowed against.",
  "quote-expired": "Collector Crypt's price offer ran out. Press Continue to get a fresh one.",
  "quote-does-not-match":
    "Collector Crypt's offer did not match this Card, so nothing was borrowed. Press Continue in about 10 minutes for a new offer: until then Collector Crypt gives the same one.",
  "window-ended": "The buyback window for this Card has ended, so it cannot be borrowed against.",
  "window-too-far":
    "Collector Crypt's buyback window for this Card looks wrong, so we will not lend against it.",
  "too-little-time-left": "Too little time is left on this Card's buyback to borrow against it safely.",
  "unsupported-standard": "This kind of Card cannot be borrowed against yet.",
  "pnft-not-enabled": "Borrowing against this kind of Card is not open yet.",
  "legacy-not-enabled": "Borrowing against this kind of Card is not open yet.",
  "compressed-not-enabled": "Borrowing against this kind of Card is not open yet.",
  "card-not-a-pnft": "We could not read this Card's details, so we cannot lend against it.",
  "card-not-a-legacy-nft": "We could not read this Card's details, so we cannot lend against it.",
  "card-not-collector-crypts": "This Card is not one we can lend against.",
  "card-encumbered":
    "This Card is locked, or someone else has a permission on it, so we cannot lend against it.",
  "card-not-held":
    "This Card is not in your wallet's main account for it, so it cannot be deposited from here.",
  "quote-memo-too-long":
    "Collector Crypt's offer for this Card cannot be used right now. Try again in a moment.",
  "rule-set-not-allowed": "This Card's transfer rules are not ones we accept, so we cannot lend against it.",
  "rule-set-revision-unreviewed":
    "The rules for this kind of Card changed and we have not checked them yet, so we cannot lend against it right now.",
  "swap-market-closed": "This market stopped taking bets, so nothing was borrowed. Go back and pick another.",
  "swap-market-invalid":
    "We cannot lend for a bet on this market, so nothing was borrowed. Go back and pick another.",
  "swap-unavailable": NOT_IN_ONE,
  "swap-too-large": NOT_IN_ONE,
  "split-seat-taken": "Someone took this answer first, so nothing was borrowed. Go back and pick another.",
  "split-unavailable": "This split stopped taking Players, so nothing was borrowed.",
  "split-price":
    "This answer's price is not the amount asked for, so nothing was borrowed. Go back and take it again.",
  "split-too-large":
    "This seat cannot go in one approval with the borrow right now, so nothing was borrowed.",
};

export const SEAT_GONE = new Set(["split-seat-taken", "split-unavailable", "split-price", "split-too-large"]);

export const CARD_TAIL_REASONS = new Set([
  "attestor-not-configured",
  "not-the-configured-attestor",
  "buyback-allowance-too-low",
  "buyback-allowance-unavailable",
  "player-not-allowed",
  "treasury-not-set",
  "paused",
  "no-buyback",
  "window-ended",
  "window-too-far",
  "too-little-time-left",
  "draw-too-large",
  "unsupported-standard",
  "pnft-not-enabled",
  "legacy-not-enabled",
  "compressed-not-enabled",
  "card-not-a-pnft",
  "card-not-a-legacy-nft",
  "card-not-collector-crypts",
  "card-encumbered",
  "card-not-held",
  "quote-memo-too-long",
  "rule-set-not-allowed",
  "rule-set-revision-unreviewed",
  "swap-market-closed",
  "swap-market-invalid",
  "swap-unavailable",
  "swap-too-large",
  "split-seat-taken",
  "split-unavailable",
  "split-price",
  "split-too-large",
]);

/** A refusal before the Deposit ends by saying what still works; one after it leaves that to the wait's held words. */
export const BEFORE_DEPOSIT_TAIL = " Keep and Sell still work.";

export function plainAttestMessage(
  failure: Extract<AttestResult, { ok: false }>,
  moment?: "beforeDeposit",
): string {
  // The server's sentence for its request limit carries how long to wait.
  if (failure.reason === "rate-limited" && failure.message) return failure.message;
  const base = PLAIN[failure.reason];
  if (base === undefined) return failure.message;
  return moment === "beforeDeposit" && CARD_TAIL_REASONS.has(failure.reason)
    ? base + BEFORE_DEPOSIT_TAIL
    : base;
}
