import { type AttemptChain, resolveAttempt, rpcAttemptChain } from "@kasor/sdk";
import { rpc } from "../chain";
import type { LoanRef } from "../loanRef";
import { saveLoanReceipt } from "../receipts";
import { type Position, settleAttempt } from "./position";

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

export async function settleKept(ref: LoanRef, position: Position): Promise<Position | null> {
  const next = await reconcileBet(position, rpcAttemptChain(rpc, "history"));
  if (next === position || !position.pending) return position;
  const now = settleAttempt(ref, position.pending.signature, next);
  if (now === next && next?.signature) saveLoanReceipt(ref, "borrow", next.signature);
  return now;
}
