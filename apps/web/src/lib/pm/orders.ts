/** Sending a prediction order. Kept apart from `position.ts`, so the screens that only remember positions do not load
 * the chain client and the market program with them. */
import { mayHaveLanded, sendAndConfirm } from "../chain";
import { NETWORK } from "../config";
import type { AppWallet } from "../wallet/types";
import { placeDirectBet } from "./bets";
import type { Order } from "./client";
import type { PmPick } from "./market";
import { builder, marketClient } from "./settings";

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

export async function prepare(order: Order) {
  if (!builder) throw new Error("Prediction is unavailable.");
  const [{ orderTransaction }, client] = await Promise.all([import("./client"), marketClient()]);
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
