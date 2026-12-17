import type { Source, Totals } from "@/lib/tokenPack/community";
import { feeOf, PAGE_OWNER_SHARE_BPS } from "../checkout/fees";
import type { BoundPurchase } from "../checkout/store";

export type Delivery = (id: string) => { price: bigint; createdAt: number } | undefined;
export function report(
  /** The purchases reserved since `start`: a page's, or every one made for a token. */
  reserved: BoundPurchase[],
  /** The page's owner: `earned` counts what this wallet is owed, for each pack and for each Card sold. */
  owner: string | undefined,
  start: number,
  end: number,
  delivered: Delivery,
  visits: (source: Source) => number,
) {
  // The reservation can precede binding by a UTC day boundary. Read each delivery once.
  const purchases = reserved.flatMap((row) => {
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
      earned = 0n,
      spent = 0n,
      units = 0n;
    for (const { session: s, purchase, amount, fee } of purchases) {
      if (source !== "all" && s.source !== source) continue;
      volume += amount;
      const owed =
        owner && fee?.owner === owner && s.wallet !== owner
          ? feeOf(amount, fee.packFeeBps, PAGE_OWNER_SHARE_BPS)
          : undefined;
      if (owed) earned += owed.atRip;
      packs++;
      wallets.add(s.wallet);
      if (s.purchaseId !== purchase) continue;
      if (s.ended === "kept") keeps++;
      if (s.ended !== "sold" || !s.saleAmount) continue;
      sales += s.saleAmount;
      if (owed) earned += owed.atSale;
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
      earned: String(earned),
      spent: String(spent),
      units: String(units),
    };
  };
  return [row("all"), row("page"), row("button")];
}
