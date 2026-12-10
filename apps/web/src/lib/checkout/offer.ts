import { describeError } from "@/lib/errorWords";
import { formatOdds, type Pack } from "@/lib/packs";

export type OfferedPack = {
  code: string;
  name: string;
  price: number;
  category: string;
  odds: { tier: string; odds: string }[];
  /** What the lowest pull sells back for, in dollars. */
  worstBuyback: number;
  /** What an average pull sells back for, in dollars: from the pack's stated expected value, else its tiers. */
  averageBuyback: number;
  averageStated: boolean;
};

const cents = (n: number) => Math.round(n * 100) / 100;
const titled = (key: string) => key.charAt(0).toUpperCase() + key.slice(1);

/** The packs an app chose, in its order, as the window shows them; one not on sale now is left out. */
export function offeredPacks(codes: readonly string[], onSale: readonly Pack[]): OfferedPack[] {
  return codes.flatMap((code) => {
    const pack = onSale.find((p) => p.code === code);
    if (!pack || pack.tiers.length === 0) return [];
    const share = pack.buybackPct / 100;
    const lowest = Math.min(...pack.tiers.map((t) => t.from));
    const fromTiers = pack.tiers.reduce((sum, t) => sum + t.odds * ((t.from + t.to) / 2), 0);
    return [
      {
        code,
        name: pack.name,
        price: pack.price,
        category: pack.category.label,
        odds: pack.tiers.map((t) => ({ tier: titled(t.key), odds: formatOdds(t.odds) })),
        worstBuyback: cents(lowest * share),
        averageBuyback: cents((pack.ev ?? fromTiers) * share),
        averageStated: pack.ev !== undefined,
      },
    ];
  });
}

/** Kasor's words for a failure, without the partner's name: the window says the packs are sold by Kasor. */
export function checkoutError(error: unknown): string {
  return describeError(error)
    .replace(/Collector Crypt's/g, "The pack seller's")
    .replace(/Collector Crypt/g, "The pack seller");
}
