import { mayHaveLanded, sendAndConfirm } from "../chain";
import { NETWORK } from "../config";
import { type LoanRef, lastLoan, loanKey, rememberLastLoan } from "../loanRef";
import { OVER_BET_SHOWN_SECONDS } from "../looseBets";
import type { AppWallet } from "../wallet/types";
import { placeDirectBet } from "./bets";
import { type Order, orderTransaction } from "./client";
import type { PmPick } from "./market";
import { builder, marketClient } from "./settings";

export type Position = Omit<PmPick, "minimum" | "end"> & {
  owner: string;
  /** When the market closes, in seconds. Records kept before this was stored have none. */
  end?: number;
  /** The swap's signature, once it confirmed. */
  signature?: string;
  claim?: string;
  /**
   * The Draw with its bet, signed but not yet known to have landed (ticket 46): `reconcileBet` settles it from the chain, into
   * the position with its `signature`, or into nothing.
   */
  pending?: { signature: string; lastValidBlockHeight: string };
};
/** Keeps the bet for its Loan; false when this browser could not save it. */
export function remember(ref: LoanRef, position: Position): boolean {
  try {
    localStorage.setItem(loanKey(`pm-${NETWORK}`, ref), JSON.stringify(position));
  } catch {
    return false;
  }
  const latest = lastLoan(ref.card);
  if (!latest || ref.loanNumber > latest.loanNumber) rememberLastLoan(ref);
  return true;
}
/** A bet whose transaction the chain refused: nothing of it is kept. */
export function forget(ref: LoanRef) {
  try {
    localStorage.removeItem(loanKey(`pm-${NETWORK}`, ref));
  } catch {
    return;
  }
}
export function remembered(ref: LoanRef) {
  try {
    const kept = JSON.parse(localStorage.getItem(loanKey(`pm-${NETWORK}`, ref)) ?? "null") as
      | (Position & { unplaced?: unknown; pending?: { via?: unknown } })
      | null;
    // a record of a build that was never released (a bet still to buy, an attempt marked by its kind) proves nothing
    if (kept && (kept.unplaced !== undefined || kept.pending?.via !== undefined)) return null;
    return kept as Position | null;
  } catch {
    return null;
  }
}

/**
 * Keeps a signed borrow and bet as pending for its Loan, before it is sent: `busy` when another attempt for the same Loan is
 * still unresolved (only one can land; its record must survive), `unsaved` when this browser could not save it.
 */
export function keepAttempt(
  ref: LoanRef,
  position: Position,
  pending: NonNullable<Position["pending"]>,
): "kept" | "busy" | "unsaved" {
  const now = remembered(ref);
  if (now?.pending && now.pending.signature !== pending.signature) return "busy";
  return remember(ref, { ...position, pending }) ? "kept" : "unsaved";
}

/**
 * Writes what one attempt became, or removes it (`next` null), only while the record is still that attempt: another tab's
 * attempt, or the bet that landed, is never overwritten by an attempt that did not. Returns the record as it now stands.
 */
export function settleAttempt(ref: LoanRef, signature: string, next: Position | null): Position | null {
  const now = remembered(ref);
  if (now?.pending?.signature !== signature) return now;
  if (next) remember(ref, next);
  else forget(ref);
  return next;
}
export function positionsFor(owner: string) {
  const rows: { ref: LoanRef; position: Position }[] = [];
  const prefix = `card-margin:pm-${NETWORK}:`;
  try {
    for (let i = 0; i < localStorage.length; i++) {
      const key = localStorage.key(i);
      if (!key?.startsWith(prefix)) continue;
      const [card, id] = key.slice(prefix.length).split(":");
      if (!card || !/^\d+$/.test(id)) continue;
      const ref = { card, loanNumber: BigInt(id) };
      const position = remembered(ref);
      // a bet still being checked may not exist: it is listed once it has landed
      if (position?.owner === owner && !position.pending) rows.push({ ref, position });
    }
  } catch {
    return rows;
  }
  return rows;
}
/** Whether `ref`'s Loan is still open: that Loan number drawn. Its winnings are then taken with the Repay, on the Card's screen. */
export function loanStillOpen(
  loan: { state: string; loanNumber: bigint } | null | undefined,
  ref: LoanRef,
): boolean {
  return loan?.state === "drawn" && loan.loanNumber === ref.loanNumber;
}

/** A wallet's bet with its own USDC, no Card or Loan behind it: built, signed and confirmed, with nothing remembered but what the wallet then holds. */
export function betWithOwnUsdc(wallet: AppWallet, pick: PmPick, amount: bigint) {
  return placeDirectBet(wallet.address, pick, amount, {
    sign: async (order) => {
      const prepared = await prepare(order);
      return { bytes: await wallet.signTransaction(prepared.wire), lastValid: prepared.lastValidBlockHeight };
    },
    send: (signed) => sendAndConfirm(signed.bytes, signed.lastValid),
    maybeLanded: mayHaveLanded,
  });
}

/** Whether a position whose Loan has closed is still listed: always until it is over, and for three days after its market closed. */
export function listsClosedPosition(position: Position, over: boolean, now: number): boolean {
  if (!over || position.end === undefined) return true;
  return now < position.end + Number(OVER_BET_SHOWN_SECONDS);
}
export async function prepare(order: Order) {
  if (!builder) throw new Error("Prediction is unavailable.");
  const client = await marketClient();
  const tx = await orderTransaction(client, NETWORK, builder, order);
  const lifetime = await client.connection.getLatestBlockhash();
  tx.recentBlockhash = lifetime.blockhash;
  return {
    wire: tx.serialize({ requireAllSignatures: false }),
    lastValidBlockHeight: BigInt(lifetime.lastValidBlockHeight),
  };
}
export async function submitOrder(wallet: AppWallet, order: Order) {
  if (wallet.address !== order.owner) throw new Error("Connect the wallet that owns this position.");
  const { wire, lastValidBlockHeight } = await prepare(order);
  return sendAndConfirm(await wallet.signTransaction(wire), lastValidBlockHeight);
}
