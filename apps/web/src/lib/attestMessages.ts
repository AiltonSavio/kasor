import type { AttestResult } from "@/server/attestor";

const PLAIN: Record<string, string> = {
  "attestor-not-wired":
    "Borrowing is not switched on in this build yet. Your Card is safe in its Custody; you can take it back.",
  "loan-not-found": "We could not find the deposit for this Card. Reload the page and try again.",
  "loan-already-drawn": "Money was already drawn against this Card. Open its Loan instead.",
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
