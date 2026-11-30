import { sendAndConfirm } from "../chain";
import { NETWORK } from "../config";
import { type LoanRef, lastLoan, loanKey, rememberLastLoan } from "../loanRef";
import { OVER_BET_SHOWN_SECONDS } from "../looseBets";
import { SendMaybeLanded } from "../rpcRetry";
import type { AppWallet } from "../wallet/types";
import { type Order, orderTransaction } from "./client";
import type { PmPick } from "./market";
import { builder, marketClient } from "./settings";

export type Position = Omit<PmPick, "minimum" | "end"> & {
  owner: string;
  /** When the market closes, in seconds. Records kept before this was stored have none. */
  end?: number;
  signature?: string;
  claim?: string;
};
export function remember(ref: LoanRef, position: Position) {
  try {
    localStorage.setItem(loanKey(`pm-${NETWORK}`, ref), JSON.stringify(position));
  } catch {
    // Wallet holdings remain readable on-chain when the browser cannot save a receipt.
    return;
  }
  const latest = lastLoan(ref.card);
  if (!latest || ref.loanNumber > latest.loanNumber) rememberLastLoan(ref);
}
export function remembered(ref: LoanRef) {
  try {
    return JSON.parse(localStorage.getItem(loanKey(`pm-${NETWORK}`, ref)) ?? "null") as Position | null;
  } catch {
    return null;
  }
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
      if (position?.owner === owner) rows.push({ ref, position });
    }
  } catch {
    return rows;
  }
  return rows;
}
/**
 * The swap a Loan pays for. The position is remembered when the chain confirms the swap. A swap that was never signed
 * (declined, the market unreadable, or the Player left the wait) or that the chain refused reached nothing, so nothing is
 * remembered. Only a send whose answer was lost may still have landed: the position is then remembered without its swap, and
 * the Card settles it from the wallet's balance.
 */
export async function buyForLoan<Signed>(
  ref: LoanRef,
  position: Position,
  deps: { sign: () => Promise<Signed>; send: (signed: Signed) => Promise<string> },
): Promise<{ placed: true; signature: string } | { placed: false; maybe: boolean }> {
  try {
    const signature = await deps.send(await deps.sign());
    remember(ref, { ...position, signature });
    return { placed: true, signature };
  } catch (e) {
    const maybe = e instanceof SendMaybeLanded;
    if (maybe) remember(ref, position);
    return { placed: false, maybe };
  }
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
