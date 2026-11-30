// The real readers for reconciling referrals (ticket 43): this server's own purchase file, which is locked to the process
// that owns it, and the chain at finalized commitment.
import { createRetryingRpc } from "@card-margin/service/rpc-retry";
import { address, type Signature } from "@solana/kit";
import type { PurchaseStore } from "@/server/purchases/store";
import { drawMessageHash } from "./bind";
import type { LandedTx, PurchaseFacts } from "./reconcile";

export function purchaseReader(store: () => PurchaseStore | undefined) {
  return async (ids: string[]): Promise<Map<string, PurchaseFacts>> => {
    const open = store();
    const facts = new Map<string, PurchaseFacts>();
    if (!open) return facts;
    for (const id of ids) {
      const p = open.get(id);
      if (!p) continue;
      facts.set(id, {
        wallet: p.wallet,
        payment: p.payment,
        card: p.card,
        resolved: p.resolution !== null,
        amount: p.amount === null ? null : BigInt(p.amount),
        cardAddress: p.cardAddress,
        deliveredAt: p.deliveredAt,
      });
    }
    return facts;
  };
}

export function chainReaders(rpcUrl: string) {
  const rpc = createRetryingRpc(rpcUrl);
  return {
    loanSignatures: async (loan: string) =>
      (await rpc.getSignaturesForAddress(address(loan), { commitment: "finalized", limit: 100 }).send()).map(
        (s) => ({
          signature: s.signature as string,
          blockTime: s.blockTime === null ? null : Number(s.blockTime),
        }),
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
