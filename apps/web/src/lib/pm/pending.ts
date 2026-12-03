import type { Signature } from "@solana/kit";
import { rpc } from "../chain";
import type { LoanRef } from "../loanRef";
import { saveLoanReceipt } from "../receipts";
import { type Position, settleAttempt } from "./position";

type Chain = {
  status: (signature: string) => Promise<{ err: unknown; confirmed: boolean } | undefined>;
  blockHeight: () => Promise<bigint>;
};

export async function reconcileBet(position: Position, chain: Chain): Promise<Position | null> {
  const { pending, ...rest } = position;
  if (!pending) return position;
  let status = await chain.status(pending.signature);
  if (!status) {
    if ((await chain.blockHeight()) <= BigInt(pending.lastValidBlockHeight)) return position;
    status = await chain.status(pending.signature);
    if (!status) return null;
  }
  if (status.err) return null;
  return status.confirmed ? { ...rest, signature: pending.signature } : position;
}

export async function settleKept(ref: LoanRef, position: Position): Promise<Position | null> {
  const next = await reconcileBet(position, {
    status: async (signature) => {
      const [s] = (
        await rpc.getSignatureStatuses([signature as Signature], { searchTransactionHistory: true }).send()
      ).value;
      if (!s) return undefined;
      return {
        err: s.err,
        confirmed: s.confirmationStatus === "confirmed" || s.confirmationStatus === "finalized",
      };
    },
    blockHeight: () => rpc.getBlockHeight({ commitment: "confirmed" }).send(),
  });
  if (next === position || !position.pending) return position;
  const now = settleAttempt(ref, position.pending.signature, next);
  if (now === next && next?.signature) saveLoanReceipt(ref, "borrow", next.signature);
  return now;
}
