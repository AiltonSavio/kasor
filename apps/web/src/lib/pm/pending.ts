import { type AttemptChain, resolveAttempt, rpcAttemptChain } from "@kasor/sdk";
import { rpc } from "../chain";
import type { LoanRef } from "../loanRef";
import { saveLoanReceipt } from "../receipts";
import { type Position, settleAttempt } from "./position";

/**
 * What became of a Draw with its bet kept pending under its signature. Landed: the position, with the bundle's signature.
 * Not landed (its refusal is confirmed, or it was never seen and its blockhash expired): nothing happened, so nothing is
 * kept (null) and it cannot be taken for a later Loan's bet. Not decided yet: still pending.
 */
export async function reconcileBet(position: Position, chain: AttemptChain): Promise<Position | null> {
  const { pending, ...rest } = position;
  if (!pending) return position;
  const { outcome } = await resolveAttempt(
    { signature: pending.signature, lastValidBlockHeight: BigInt(pending.lastValidBlockHeight) },
    chain,
  );
  if (outcome === "unknown") return position;
  return outcome === "landed" ? { ...rest, signature: pending.signature } : null;
}

/**
 * `reconcileBet` on the chain, keeping what it finds: the bet's record is rewritten when it landed (with the Loan's borrow
 * receipt, which a lost answer never saved) and removed when it never happened, but only while it is still pending under the same
 * signature. Returns the bet as it now stands, or null.
 */
export async function settleKept(ref: LoanRef, position: Position): Promise<Position | null> {
  const next = await reconcileBet(position, rpcAttemptChain(rpc, "history"));
  if (next === position || !position.pending) return position;
  // Another tab may have kept something newer meanwhile: only the pending record this one settled is rewritten.
  const now = settleAttempt(ref, position.pending.signature, next);
  if (now === next && next?.signature) saveLoanReceipt(ref, "borrow", next.signature);
  return now;
}
