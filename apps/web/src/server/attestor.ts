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

export type AttestRefusal = "ATTESTOR_NOT_WIRED" | "TOO_LITTLE_TIME" | "NOT_ELIGIBLE" | "REFUSED";

export type AttestResult =
  | {
      ok: true /** A base64 Draw transaction already signed by the Attestor, waiting for the Player's signature. */;
      transaction: string;
    }
  | { ok: false; reason: AttestRefusal; message: string };

export async function attestDraw(_input: AttestInput): Promise<AttestResult> {
  return {
    ok: false,
    reason: "ATTESTOR_NOT_WIRED",
    message: "The Attestor is not connected to this build yet, so a Draw cannot be built.",
  };
}
