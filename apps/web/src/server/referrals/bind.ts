// Binding a referral code when an activity starts (ticket 43): the browser sends the code it keeps with the pack's reservation
// and with the Draw's attestation, and it is bound to that exact Purchase, or to the exact Draw message the Attestor signed.
import { createHash } from "node:crypto";
import { getBase64Encoder, getTransactionDecoder } from "@solana/kit";
import { parseRefCode } from "@/lib/referral";
import type { ReferralStore } from "./store";

/**
 * The hash of a transaction's message: the same for the Draw the Attestor handed out and for the one that landed with the
 * Player's signature, and different for any other transaction.
 */
export function drawMessageHash(base64Transaction: string): string {
  const bytes = getBase64Encoder().encode(base64Transaction);
  const { messageBytes } = getTransactionDecoder().decode(bytes);
  return createHash("sha256").update(Uint8Array.from(messageBytes)).digest("hex");
}

/** Binds the reservation's code to its Purchase; false when there is no valid code or it was bound already. */
export function bindRip(
  store: ReferralStore | undefined,
  input: { ref: unknown; wallet: string; purchaseId: string },
  now = Date.now(),
): boolean {
  const code = parseRefCode(typeof input.ref === "string" ? input.ref : undefined);
  if (!store || !code) return false;
  return store.bind({ kind: "rip", key: input.purchaseId, code, wallet: input.wallet, at: now });
}

/** What an attestation returns that a binding needs. */
export type AttestedDraw = {
  transaction: string;
  draw: { card: string; loan: string; player: string; principal: string; fee: string };
};

/** Binds the attestation's code to the Draw message the Attestor signed; false when there is no valid code. */
export function bindDraw(
  store: ReferralStore | undefined,
  input: { ref: unknown; outcome: AttestedDraw },
  now = Date.now(),
): boolean {
  const code = parseRefCode(typeof input.ref === "string" ? input.ref : undefined);
  if (!store || !code) return false;
  const { outcome } = input;
  const terms = outcome.draw;
  return store.bind({
    kind: "borrow",
    key: drawMessageHash(outcome.transaction),
    code,
    wallet: terms.player,
    card: terms.card,
    loan: terms.loan,
    principal: BigInt(terms.principal),
    fee: BigInt(terms.fee),
    at: now,
  });
}
