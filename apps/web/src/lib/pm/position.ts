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
  end?: number;
  signature?: string;
  claim?: string;
  pending?: { signature: string; lastValidBlockHeight: string };
};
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
export function forget(ref: LoanRef) {
  try {
    localStorage.removeItem(loanKey(`pm-${NETWORK}`, ref));
  } catch {
    return;
  }
}
export function remembered(ref: LoanRef, storage?: Pick<Storage, "getItem">, network: string = NETWORK) {
  try {
    const kept = JSON.parse((storage ?? localStorage).getItem(loanKey(`pm-${network}`, ref)) ?? "null") as
      | (Position & { unplaced?: unknown; pending?: { via?: unknown } })
      | null;
    if (kept && (kept.unplaced !== undefined || kept.pending?.via !== undefined)) return null;
    return kept as Position | null;
  } catch {
    return null;
  }
}

export function keepAttempt(
  ref: LoanRef,
  position: Position,
  pending: NonNullable<Position["pending"]>,
): "kept" | "busy" | "unsaved" {
  const now = remembered(ref);
  if (now?.pending && now.pending.signature !== pending.signature) return "busy";
  return remember(ref, { ...position, pending }) ? "kept" : "unsaved";
}

export function settleAttempt(ref: LoanRef, signature: string, next: Position | null): Position | null {
  const now = remembered(ref);
  if (now?.pending?.signature !== signature) return now;
  if (next) remember(ref, next);
  else forget(ref);
  return next;
}
export function positionsFor(owner: string) {
  const rows: { ref: LoanRef; position: Position }[] = [];
  const prefix = `kasor:pm-${NETWORK}:`;
  try {
    for (let i = 0; i < localStorage.length; i++) {
      const key = localStorage.key(i);
      if (!key?.startsWith(prefix)) continue;
      const [card, id] = key.slice(prefix.length).split(":");
      if (!card || !/^\d+$/.test(id)) continue;
      const ref = { card, loanNumber: BigInt(id) };
      const position = remembered(ref);
      if (position?.owner === owner && !position.pending) rows.push({ ref, position });
    }
  } catch {
    return rows;
  }
  return rows;
}
export function loanStillOpen(
  loan: { state: string; loanNumber: bigint } | null | undefined,
  ref: LoanRef,
): boolean {
  return loan?.state === "drawn" && loan.loanNumber === ref.loanNumber;
}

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
