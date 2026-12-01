import { definitelyNotLanded, sendAndConfirm, transactionSignature } from "../chain";
import { NETWORK } from "../config";
import { type LoanRef, lastLoan, loanKey, rememberLastLoan } from "../loanRef";
import { OVER_BET_SHOWN_SECONDS } from "../looseBets";
import type { AppWallet } from "../wallet/types";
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
   * A transaction signed for this bet whose outcome is not known yet (ticket 46): the bundle that carries the swap, the plain
   * Draw the swap follows, or the swap bought on its own. `reconcileBet` settles it from the chain.
   */
  pending?: { signature: string; lastValidBlockHeight: string; via: "bundle" | "borrow" | "swap" };
  /** The Loan's Draw confirmed without the swap: the bet is still to buy. */
  unplaced?: true;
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
      // a bet that was not placed has no position to list
      if (position?.owner === owner && !position.unplaced) rows.push({ ref, position });
    }
  } catch {
    return rows;
  }
  return rows;
}
/**
 * The swap a Loan pays for, bought in its own approval. A swap that was never signed reached nothing, and nothing is written.
 * Once signed it is kept pending under its signature before it is sent, so a tab closed mid-send leaves a record the Card
 * settles from the chain (`reconcileBet`), never one that offers the same bet again. Confirmed: the position with its swap. Known
 * never to have landed (refused in preflight or on chain, or expired): still to buy. Anything else stays pending.
 */
export async function buyForLoan<Signed extends { signature: string; lastValidBlockHeight: bigint }>(
  ref: LoanRef,
  position: Position,
  deps: { sign: () => Promise<Signed>; send: (signed: Signed) => Promise<string> },
): Promise<{ placed: true; signature: string } | { placed: false; maybe: boolean }> {
  let signed: Signed;
  try {
    signed = await deps.sign();
  } catch {
    return { placed: false, maybe: false };
  }
  remember(ref, {
    ...position,
    pending: {
      signature: signed.signature,
      lastValidBlockHeight: signed.lastValidBlockHeight.toString(),
      via: "swap",
    },
  });
  try {
    const signature = await deps.send(signed);
    remember(ref, { ...position, signature });
    return { placed: true, signature };
  } catch (e) {
    if (!definitelyNotLanded(e)) return { placed: false, maybe: true };
    remember(ref, { ...position, unplaced: true });
    return { placed: false, maybe: false };
  }
}

/** The order that spends `amount` of the Loan's USDC on the pick. */
export const buyOrder = (owner: string, pick: PmPick, amount: bigint): Order => ({
  kind: "buy",
  market: pick.market,
  side: pick.side,
  owner,
  amount: Number(amount),
  minimum: pick.minimum,
});

/** `buyForLoan` with the Player's wallet: the order is built and signed, then sent and confirmed. */
export function buyWithWallet(wallet: AppWallet, ref: LoanRef, pick: PmPick, amount: bigint) {
  return buyForLoan(
    ref,
    { market: pick.market, side: pick.side, title: pick.title, end: pick.end, owner: wallet.address },
    {
      sign: async () => {
        const order = await prepare(buyOrder(wallet.address, pick, amount));
        const bytes = await wallet.signTransaction(order.wire);
        return {
          bytes,
          signature: transactionSignature(bytes),
          lastValidBlockHeight: order.lastValidBlockHeight,
        };
      },
      send: (signed) => sendAndConfirm(signed.bytes, signed.lastValidBlockHeight),
    },
  );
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
