import { createHash } from "node:crypto";
import { getBase64Encoder, getTransactionDecoder } from "@solana/kit";
import { parseRefCode } from "@/lib/referral";
import type { ReferralStore } from "./store";

export function drawMessageHash(base64Transaction: string): string {
  const bytes = getBase64Encoder().encode(base64Transaction);
  const { messageBytes } = getTransactionDecoder().decode(bytes);
  return createHash("sha256").update(Uint8Array.from(messageBytes)).digest("hex");
}

export function bindRip(
  store: ReferralStore | undefined,
  input: { ref: unknown; wallet: string; purchaseId: string },
  now = Date.now(),
): boolean {
  const code = parseRefCode(input.ref);
  if (!store || !code) return false;
  return store.bind({ kind: "rip", key: input.purchaseId, code, wallet: input.wallet, at: now });
}

export type AttestedDraw = {
  transaction: string;
  draw: { card: string; loan: string; player: string; principal: string; fee: string };
};

export function bindDraw(
  store: ReferralStore | undefined,
  input: { ref: unknown; outcome: AttestedDraw },
  now = Date.now(),
): boolean {
  const code = parseRefCode(input.ref);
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
