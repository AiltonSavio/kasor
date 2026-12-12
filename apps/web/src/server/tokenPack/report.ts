import type { Source, Totals } from "@/lib/tokenPack/community";
import type { CheckoutStore } from "../checkout/store";

export function report(
  store: CheckoutStore,
  id: string,
  start: number,
  end: number,
  delivered: (id: string) => bigint | undefined,
  visits: (source: Source) => number,
) {
  const purchases = store.pagePurchases(id, start, end);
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
    for (const { session: s, purchase } of purchases) {
      if (source !== "all" && s.source !== source) continue;
      const amount = delivered(purchase);
      if (amount === undefined) continue;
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
