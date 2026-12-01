import type { Signature } from "@solana/kit";
import { rpc } from "../chain";
import type { LoanRef } from "../loanRef";
import { forget, type Position, remember } from "./position";

type Chain = {
  /** The signature's outcome when the chain has seen it: its error, and whether it is confirmed. */
  status: (signature: string) => Promise<{ err: unknown; confirmed: boolean } | undefined>;
  blockHeight: () => Promise<bigint>;
};

/**
 * What became of a bet kept pending under its signature. Confirmed: a bundle's swap is the Loan's, and after a plain Draw the
 * bet is still to buy. Refused, or never seen once its blockhash expired: nothing happened, so it is forgotten (null) and cannot
 * be taken for a later Loan's bet. Otherwise it stays pending.
 */
export async function reconcileBet(position: Position, chain: Chain): Promise<Position | null> {
  const { pending, ...rest } = position;
  if (!pending) return position;
  const status = await chain.status(pending.signature);
  if (status?.err) return null;
  if (status?.confirmed) {
    return pending.via === "bundle" ? { ...rest, signature: pending.signature } : { ...rest, unplaced: true };
  }
  if (!status && (await chain.blockHeight()) > BigInt(pending.lastValidBlockHeight)) return null;
  return position;
}

/**
 * `reconcileBet` on the chain, keeping what it finds: the bet's record is rewritten when it settled and removed when it never
 * happened. Returns the bet as it now stands, or null.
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
  if (next) remember(ref, next);
  else forget(ref);
  return next;
}
