import type { OwnerRipRecord, SaleRead } from "../checkout/routes";

export type RowCheck = { ok: true } | { ok: false; fault: string };

/**
 * One row of the server's record checked against the chain by a machine that is not the server. The row is owed only
 * if its payment is a finalized transaction the buyer signed that took exactly the pack's price in USDC from them,
 * and, when the row claims the Card was sold, its sale is a finalized transaction the buyer signed in which only a
 * buyback payer's own signed USDC paid out: to the buyer, or into the swap sold with it. `undefined` for a read means the chain has no such finalized transaction.
 */
export function checkRow(
  row: Pick<OwnerRipRecord, "wallet" | "price" | "paymentSignature" | "saleSignature">,
  chain: { payment: SaleRead | undefined; sale: SaleRead | undefined },
  buybackPayers: readonly string[],
): RowCheck {
  const fault = (text: string): RowCheck => ({ ok: false, fault: text });
  if (!row.paymentSignature) return fault("the row names no payment");
  const { payment, sale } = chain;
  if (!payment) return fault("the chain has no finalized payment with this signature");
  if (payment.failed) return fault("the payment failed on chain");
  if (!payment.signers.includes(row.wallet)) return fault("the buyer did not sign the payment");
  if ((payment.usdcChange[row.wallet] ?? 0n) !== -BigInt(row.price))
    return fault("the payment did not take the pack's price from the buyer");
  if (!row.saleSignature) return { ok: true };
  if (!sale) return fault("the chain has no finalized sale with this signature");
  if (sale.failed) return fault("the sale failed on chain");
  if (!sale.signers.includes(row.wallet)) return fault("the buyer did not sign the sale");
  // A sale swapped in the same transaction (ADR 0017) leaves the buyer's USDC where it was: the buyback paid the swap.
  const received = sale.usdcChange[row.wallet] ?? 0n;
  const payers = Object.entries(sale.usdcChange).filter(([who, change]) => change < 0n && who !== row.wallet);
  const paid = payers.reduce((sum, [, change]) => sum - change, 0n);
  if (
    received < 0n ||
    paid <= 0n ||
    payers.some(([who]) => !buybackPayers.includes(who) || !sale.signers.includes(who)) ||
    paid < received
  )
    return fault("the sale was not paid by the vault's buyback");
  return { ok: true };
}

/** Rows that name a payment or a sale another row already names: one pack is owed once. */
export function repeated(rows: Pick<OwnerRipRecord, "purchase" | "paymentSignature" | "saleSignature">[]) {
  const seen = new Map<string, string>();
  const twice = new Set<string>();
  for (const row of rows)
    for (const signature of [row.paymentSignature, row.saleSignature]) {
      if (!signature) continue;
      const first = seen.get(signature);
      if (first !== undefined) twice.add(first).add(row.purchase);
      else seen.set(signature, row.purchase);
    }
  return twice;
}
