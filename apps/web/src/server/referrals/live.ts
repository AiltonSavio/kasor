// The real readers for reconciling referrals (ticket 43): the Purchase file, opened read-only beside the server that owns
// it, and the chain at finalized commitment.
import { DatabaseSync } from "node:sqlite";
import { createRetryingRpc } from "@card-margin/service/rpc-retry";
import { address, type Signature } from "@solana/kit";
import { drawMessageHash } from "./bind";
import type { LandedTx, PurchaseFacts } from "./reconcile";

export function purchaseReader(file: string) {
  return async (ids: string[]): Promise<Map<string, PurchaseFacts>> => {
    const db = new DatabaseSync(file, { readOnly: true, readBigInts: true });
    try {
      const rows = db
        .prepare(
          `SELECT id, wallet, payment, card, resolution, amount, card_address, delivered_at FROM purchases
           WHERE id IN (${ids.map(() => "?").join(",")})`,
        )
        .all(...ids) as Record<string, unknown>[];
      return new Map(
        rows.map((r) => [
          String(r.id),
          {
            wallet: String(r.wallet),
            payment: r.payment as PurchaseFacts["payment"],
            card: r.card as PurchaseFacts["card"],
            resolved: r.resolution !== null,
            amount: r.amount === null ? null : BigInt(r.amount as bigint),
            cardAddress: r.card_address === null ? null : String(r.card_address),
            deliveredAt: r.delivered_at === null ? null : Number(r.delivered_at),
          },
        ]),
      );
    } finally {
      db.close();
    }
  };
}

export function chainReaders(rpcUrl: string) {
  const rpc = createRetryingRpc(rpcUrl);
  return {
    loanSignatures: async (loan: string): Promise<string[]> =>
      (await rpc.getSignaturesForAddress(address(loan), { commitment: "finalized", limit: 100 }).send()).map(
        (s) => s.signature,
      ),
    readLanded: async (signature: string): Promise<LandedTx | undefined> => {
      const tx = await rpc
        .getTransaction(signature as Signature, {
          encoding: "base64",
          commitment: "finalized",
          maxSupportedTransactionVersion: 0,
        })
        .send();
      if (!tx) return undefined;
      return {
        messageHash: drawMessageHash(tx.transaction[0]),
        failed: tx.meta?.err !== null && tx.meta?.err !== undefined,
        blockTime: Number(tx.blockTime ?? 0),
      };
    },
  };
}
