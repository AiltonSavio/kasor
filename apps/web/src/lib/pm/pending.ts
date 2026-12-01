import type { Signature } from "@solana/kit";
import { rpc } from "../chain";
import type { LoanRef } from "../loanRef";
import { forget, type Position, remember, remembered } from "./position";

type Chain = {
  /** The signature's outcome when the chain has seen it: its error, and whether it is confirmed. */
  status: (signature: string) => Promise<{ err: unknown; confirmed: boolean } | undefined>;
  blockHeight: () => Promise<bigint>;
};

/**
 * What became of a bet kept pending under its signature. Confirmed: a bundle's or a swap's purchase is the Loan's, and after a
 * plain Draw the bet is still to buy. Refused, or never seen once its blockhash expired (read once more after seeing the expiry,
 * since it may have landed in between): nothing happened. A bundle or a plain Draw then leaves nothing (null), so it cannot be
 * taken for a later Loan's bet; a swap bought on its own after its Draw leaves the bet still to buy. Otherwise it stays pending.
 */
export async function reconcileBet(position: Position, chain: Chain): Promise<Position | null> {
  const { pending, ...rest } = position;
  if (!pending) return position;
  const landed = {
    ...rest,
    ...(pending.via === "borrow" ? { unplaced: true as const } : { signature: pending.signature }),
  };
  const failed = pending.via === "swap" ? { ...rest, unplaced: true as const } : null;
  let status = await chain.status(pending.signature);
  if (!status) {
    if ((await chain.blockHeight()) <= BigInt(pending.lastValidBlockHeight)) return position;
    status = await chain.status(pending.signature);
    if (!status) return failed;
  }
  if (status.err) return failed;
  return status.confirmed ? landed : position;
}

/**
 * `reconcileBet` on the chain, keeping what it finds: the bet's record is rewritten when it settled and removed when it never
 * happened, but only while it is still pending under the same signature. Returns the bet as it now stands, or null.
 */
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
  if (next === position) return position;
  // Another tab may have kept something newer meanwhile: write only over the pending record this one settled.
  const now = remembered(ref);
  if (now?.pending?.signature !== position.pending?.signature) return now;
  if (next) remember(ref, next);
  else forget(ref);
  return next;
}
