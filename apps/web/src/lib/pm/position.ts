import { NETWORK } from "../config";
import { type LoanRef, lastLoan, loanKey, rememberLastLoan } from "../loanRef";
import type { PmPick } from "./market";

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
