import { sendAndConfirm } from "../chain";
import { NETWORK } from "../config";
import { type LoanRef, lastLoan, loanKey, rememberLastLoan } from "../loanRef";
import type { AppWallet } from "../wallet/types";
import { type Order, orderTransaction } from "./client";
import type { PmPick } from "./market";
import { builder, marketClient } from "./settings";

export type Position = Omit<PmPick, "minimum"> & { owner: string; signature?: string; claim?: string };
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
 * The swap a Loan pays for. A swap that was never signed (declined, the market unreadable, or the Player left the wait) reached
 * nothing, so nothing is remembered. Once signed, the position is remembered before the send: an answer lost on the way may
 * still be a swap that landed, and the Card then settles it from the wallet's balance.
 */
export async function buyForLoan<Signed>(
  ref: LoanRef,
  position: Position,
  deps: { sign: () => Promise<Signed>; send: (signed: Signed) => Promise<string> },
): Promise<{ sent: false } | { sent: true; signature?: string }> {
  let signed: Signed;
  try {
    signed = await deps.sign();
  } catch {
    return { sent: false };
  }
  remember(ref, position);
  try {
    const signature = await deps.send(signed);
    remember(ref, { ...position, signature });
    return { sent: true, signature };
  } catch {
    return { sent: true };
  }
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
