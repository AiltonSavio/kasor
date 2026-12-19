import { inGroups } from "@/lib/inGroups";
import type { ReferralStore } from "./store";

export type PurchaseFacts = {
  wallet: string;
  payment: "unsigned" | "accepted" | "paid" | "failed" | "expired";
  card: "none" | "candidate" | "delivered";
  resolved: boolean;
  amount: bigint | null;
  cardAddress: string | null;
  deliveredAt: number | null;
};

export type LandedTx = { messageHash: string; failed: boolean; blockTime: number };

export const PURCHASE_MISSING_MS = 86_400_000;

const CLOCK_MARGIN_SECS = 120;

export const DRAW_LANDS_WITHIN_MS = 3_600_000;

export async function reconcileReferrals(deps: {
  store: ReferralStore;
  now?: () => number;
  readPurchases: (ids: string[]) => Promise<Map<string, PurchaseFacts>>;
  loanSignatures: (loan: string) => Promise<{ signature: string; blockTime: number | null }[]>;
  readLanded: (signature: string) => Promise<LandedTx | undefined>;
}): Promise<{ credited: number; dropped: number }> {
  const { store } = deps;
  const now = deps.now ?? Date.now;
  let credited = 0;
  let dropped = 0;
  const pending = store.pending();

  const rips = pending.filter((r) => r.kind === "rip");
  const purchases = rips.length > 0 ? await deps.readPurchases(rips.map((r) => r.key)) : new Map();
  for (const r of rips) {
    const p = purchases.get(r.key);
    if (!p) {
      if (now() - r.boundAt >= PURCHASE_MISSING_MS) {
        store.drop("rip", r.key, "no such Purchase");
        dropped++;
      }
      continue;
    }
    const dead = p.wallet !== r.wallet || p.resolved || p.payment === "failed" || p.payment === "expired";
    if (dead) {
      store.drop(
        "rip",
        r.key,
        p.wallet !== r.wallet
          ? "another wallet's Purchase"
          : `payment ${p.payment}${p.resolved ? ", resolved" : ""}`,
      );
      dropped++;
    } else if (
      p.payment === "paid" &&
      p.card === "delivered" &&
      p.amount !== null &&
      p.deliveredAt !== null
    ) {
      store.credit("rip", r.key, { amount: p.amount, convertedAt: p.deliveredAt });
      credited++;
    }
  }

  const byLoan = new Map<string, typeof pending>();
  for (const r of pending)
    if (r.kind === "borrow" && r.loan) byLoan.set(r.loan, [...(byLoan.get(r.loan) ?? []), r]);
  for (const [loan, borrows] of byLoan) {
    const since = Math.min(...borrows.map((r) => r.boundAt)) / 1000 - CLOCK_MARGIN_SECS;
    const recent = (await deps.loanSignatures(loan)).filter(
      ({ blockTime }) => blockTime === null || blockTime >= since,
    );
    // A Loan lists up to 100 signatures: read them a few at a time, not all at once.
    const txs = await inGroups(recent, 8, async ({ signature }) => {
      const tx = await deps.readLanded(signature);
      return tx ? { ...tx, signature } : undefined;
    });
    const landed = txs.filter((tx): tx is LandedTx & { signature: string } => !!tx);
    for (const r of borrows) {
      const tx = landed.find((t) => t.messageHash === r.key);
      if (tx?.failed) {
        store.drop("borrow", r.key, "its transaction failed");
        dropped++;
      } else if (tx && r.principal !== null) {
        store.credit("borrow", r.key, {
          amount: r.principal,
          signature: tx.signature,
          convertedAt: tx.blockTime * 1000,
        });
        credited++;
      } else if (now() - r.boundAt >= DRAW_LANDS_WITHIN_MS) {
        store.drop("borrow", r.key, "it never landed");
        dropped++;
      }
    }
  }
  return { credited, dropped };
}
