import type { Source, Totals } from "@/lib/tokenPack/community";
import type { CheckoutStore } from "../checkout/store";

export type Delivery = (id: string) => { price: bigint; createdAt: number } | undefined;
export function report(
  store: CheckoutStore,
  id: string,
  start: number,
  end: number,
  delivered: Delivery,
  visits: (source: Source) => number,
) {
  // The reservation can precede binding by a UTC day boundary. Read each delivery once.
  const purchases = store.pagePurchases(id, start).flatMap((row) => {
    const value = delivered(row.purchase);
    return value && value.createdAt >= start && value.createdAt < end
      ? [{ ...row, amount: value.price }]
      : [];
  });
  const counts = { page: visits("page"), button: visits("button") };
  const row = (source: Totals["source"]): Totals => {
    const wallets = new Set<string>();
    let packs = 0,
      keeps = 0,
      converted = 0,
      decimals = 0,
      volume = 0n,
      sales = 0n,
      spent = 0n,
      units = 0n;
    for (const { session: s, purchase, amount } of purchases) {
      if (source !== "all" && s.source !== source) continue;
      volume += amount;
      packs++;
      wallets.add(s.wallet);
      if (s.purchaseId !== purchase) continue;
      if (s.ended === "kept") keeps++;
      if (s.ended !== "sold" || !s.saleAmount) continue;
      sales += s.saleAmount;
      if (!s.swap || s.swap.mint !== s.depositToken) continue;
      converted++;
      spent += s.saleAmount;
      decimals = s.swap.decimals;
      units += s.swap.amount;
    }
    return {
      source,
      visits: source === "all" ? counts.button + counts.page : counts[source],
      buyers: wallets.size,
      packs,
      keeps,
      converted,
      decimals,
      volume: String(volume),
      sales: String(sales),
      spent: String(spent),
      units: String(units),
    };
  };
  return [row("all"), row("page"), row("button")];
}
