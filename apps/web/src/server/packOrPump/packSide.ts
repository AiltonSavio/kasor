// Pack or Pump's pack side: what one pull of a pack pays back if sold at once, from every Card the pack holds and its
// stated odds. Kasor's own reading of the pack's listing, in the same four bands as the coins.

import type { Pack, TierKey } from "@/lib/packs";
import type { StockPageRead } from "../packSplit/stockRead";
import { BANDS, type Band, bandOf, fourFigures } from "./rule";

export type PackSide = {
  code: string;
  name: string;
  price: number;
  bands: Record<Band, number>;
  /** The middle pull's share of the price back, weighted by the odds. */
  typical: number;
  average: number;
  worst: number;
  /** The top pull's share back. Absent from a side read before it was kept. */
  best?: number;
  cards: number;
};

type Stated = Pick<Pack, "code" | "name" | "price" | "buybackPct" | "tiers">;

/** Undefined when a tier the pack can pull holds no Card: its pulls could not be told. */
export function packSide(pack: Stated, values: Partial<Record<TierKey, number[]>>): PackSide | undefined {
  const pulls: { ratio: number; weight: number }[] = [];
  for (const tier of pack.tiers) {
    if (tier.odds <= 0) continue;
    const cards = values[tier.key] ?? [];
    if (cards.length === 0) return undefined;
    for (const value of cards)
      pulls.push({ ratio: (value * pack.buybackPct) / 100 / pack.price, weight: tier.odds / cards.length });
  }
  const total = pulls.reduce((sum, p) => sum + p.weight, 0);
  if (pulls.length === 0 || total <= 0) return undefined;
  const sorted = [...pulls].sort((a, b) => a.ratio - b.ratio);
  let below = 0;
  const middle =
    sorted.find((p) => {
      below += p.weight;
      return below >= total / 2;
    }) ?? sorted[sorted.length - 1];
  const share = (band: Band) =>
    Number(
      (pulls.filter((p) => bandOf(p.ratio) === band).reduce((s, p) => s + p.weight, 0) / total).toFixed(4),
    );
  return {
    code: pack.code,
    name: pack.name,
    price: pack.price,
    bands: Object.fromEntries(BANDS.map((b) => [b, share(b)])) as Record<Band, number>,
    typical: fourFigures(middle?.ratio ?? 0),
    average: pulls.reduce((sum, p) => sum + p.ratio * p.weight, 0) / total,
    worst: fourFigures(sorted[0]?.ratio ?? 0),
    best: fourFigures(sorted[sorted.length - 1]?.ratio ?? 0),
    cards: pulls.length,
  };
}

/** Each pullable tier's Cards' insured values, from every page of the pack's listing. */
export async function readPackValues(
  pack: Pick<Pack, "code" | "tiers">,
  page: StockPageRead,
): Promise<Partial<Record<TierKey, number[]>>> {
  const out: Partial<Record<TierKey, number[]>> = {};
  for (const tier of pack.tiers) {
    if (tier.odds <= 0) continue;
    const values: number[] = [];
    let cursor: string | undefined;
    do {
      const { nfts, next } = await page(pack.code, tier.key, cursor);
      for (const nft of nfts) {
        const value = Number(nft.insured_value);
        if (Number.isFinite(value)) values.push(value);
      }
      cursor = next;
    } while (cursor);
    out[tier.key] = values;
  }
  return out;
}
