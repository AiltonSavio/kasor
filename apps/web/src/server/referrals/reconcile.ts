// Crediting bound referrals (ticket 43): a rip when our own Purchase record shows its Card delivered to the wallet that
// reserved it, a borrow when the exact Draw message that was attested is finalized on chain. Nothing the browser says counts.
import type { ReferralStore } from "./store";

/** What the Purchase record says of one Purchase. */
export type PurchaseFacts = {
  wallet: string;
  payment: "unsigned" | "accepted" | "paid" | "failed" | "expired";
  card: "none" | "candidate" | "delivered";
  /** A person refunded it or wrote it off. */
  resolved: boolean;
  /** The verified payment, in USDC base units. */
  amount: bigint | null;
  cardAddress: string | null;
  deliveredAt: number | null;
};

/** A finalized transaction on a Loan. */
export type LandedTx = { messageHash: string; failed: boolean; blockTime: number };

/** A rip whose Purchase is not in the record this long after its reservation is dropped. */
export const PURCHASE_MISSING_MS = 86_400_000;

/** How far a block's time may sit before our server's clock. */
const CLOCK_MARGIN_SECS = 120;

/** An attested Draw not seen on chain this long after its attestation will never land: its blockhash is long gone. */
export const DRAW_LANDS_WITHIN_MS = 3_600_000;

export async function reconcileReferrals(deps: {
  store: ReferralStore;
  now?: () => number;
  readPurchases: (ids: string[]) => Promise<Map<string, PurchaseFacts>>;
  /** Finalized signatures on a Loan account, newest first, with their block time in seconds. */
  loanSignatures: (loan: string) => Promise<{ signature: string; blockTime: number | null }[]>;
  /** A finalized transaction; undefined when it is not finalized. */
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
      // bound at its reservation in this server's own file, so it is there unless the file was replaced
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

  // Every pending Draw on one Loan is matched against that Loan's transactions, read once.
  const byLoan = new Map<string, typeof pending>();
  for (const r of pending)
    if (r.kind === "borrow" && r.loan) byLoan.set(r.loan, [...(byLoan.get(r.loan) ?? []), r]);
  for (const [loan, borrows] of byLoan) {
    // only what landed after the earliest of these attestations, less a margin for clocks, is read in full
    const since = Math.min(...borrows.map((r) => r.boundAt)) / 1000 - CLOCK_MARGIN_SECS;
    const landed: (LandedTx & { signature: string })[] = [];
    for (const { signature, blockTime } of await deps.loanSignatures(loan)) {
      if (blockTime !== null && blockTime < since) continue;
      const tx = await deps.readLanded(signature);
      if (tx) landed.push({ ...tx, signature });
    }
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
