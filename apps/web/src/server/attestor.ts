// The one place the web app meets the Attestor. The real Attestor is a library function in `apps/service`
// (ticket 09); until it is wired this module refuses by name. Nothing in the web app signs with an Attestor key,
// not even in development.
import type { CustodyQuote } from "@/lib/cc";

export type AttestInput = {
  /** The Card's address; the Attestor reads its `buybackExpiresAt` itself. */
  card: string;
  player: string;
  /** Principal in USDC base units, as a decimal string. */
  principal: string;
  /** The `quote` Collector Crypt signed for the Card's Custody. */
  quote: CustodyQuote;
};

/** Lower-case kebab reasons the service's function returns; amount refusals carry their own names. */
export type AttestReason =
  | "attestor-not-wired"
  | "loan-not-found"
  | "loan-already-drawn"
  | "not-the-loans-player"
  | "paused"
  | "card-not-in-custody"
  | "player-usdc-account-missing"
  | "no-buyback"
  | "quote-expired"
  | "quote-does-not-match"
  | "window-ended"
  | "window-too-far"
  | "too-little-time-left"
  | (string & {});

export type AttestResult =
  | {
      ok: true;
      /** A base64 Draw transaction already signed by the Attestor, waiting for the Player's signature. */
      transaction: string;
      blockhash: string;
      lastValidBlockHeight: string;
      /** What the Draw will set on the Loan, as decimal strings (USDC base units, unix seconds). */
      draw: { principal: string; fee: string; floor: string; windowEnd: string; deadline: string };
    }
  | {
      ok: false;
      /** "refused": the request cannot succeed as asked. "unavailable": try again later. */
      kind: "refused" | "unavailable";
      reason: AttestReason;
      message: string;
    };

export async function attestDraw(_input: AttestInput): Promise<AttestResult> {
  return {
    ok: false,
    kind: "unavailable",
    reason: "attestor-not-wired",
    message: "The Attestor is not connected to this build yet, so a Draw cannot be built.",
  };
}
