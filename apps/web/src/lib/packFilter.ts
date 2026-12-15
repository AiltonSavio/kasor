import { CATEGORIES, MIXED, type Pack } from "./packs";

const CHIP_CATEGORIES = [...CATEGORIES, MIXED];

export type Chip = { id: string; label: string };
export const ALL: Chip = { id: "all", label: "All" };

export function chipsFor(packs: readonly Pack[], chosen?: string): Chip[] {
  const present = new Set(packs.map((p) => p.category.chip));
  if (chosen && chosen !== ALL.id) present.add(chosen);
  const known = CHIP_CATEGORIES.filter((c) => present.has(c.chip)).map((c) => ({
    id: c.chip,
    label: c.label,
  }));
  const knownIds = new Set(known.map((c) => c.id));
  const unknown = new Map<string, Chip>();
  for (const p of packs)
    if (!knownIds.has(p.category.chip))
      unknown.set(p.category.chip, { id: p.category.chip, label: p.category.label });
  return [ALL, ...known, ...unknown.values()];
}

export function filterPacks(packs: readonly Pack[], chip: string): Pack[] {
  return chip === ALL.id ? [...packs] : packs.filter((p) => p.category.chip === chip);
}

export function chipFromQuery(value: string | null | undefined): string {
  return value && CHIP_CATEGORIES.some((c) => c.chip === value) ? value : ALL.id;
}

export function indexAfterChip(current: string | undefined, shown: readonly Pack[]): number {
  const i = current ? shown.findIndex((p) => p.code === current) : -1;
  return Math.max(0, i);
}

export function chipLabel(id: string): string {
  return CHIP_CATEGORIES.find((c) => c.chip === id)?.label ?? ALL.label;
}

/** A filter that shows at least `pack`: its franchise chip and its price (none for any price). */
export type FilterChoice = { chip: string; price?: number; pack: Pack };

/** The cheaper of the Packs whose price is closest to `price`. */
function closest(packs: readonly Pack[], price: number): Pack | undefined {
  let best: Pack | undefined;
  for (const p of packs) {
    const gap = Math.abs(p.price - price);
    const bestGap = best ? Math.abs(best.price - price) : Number.POSITIVE_INFINITY;
    if (gap < bestGap || (gap === bestGap && best && p.price < best.price)) best = p;
  }
  return best;
}

/**
 * The filters nearest to a chip and price that show no Pack: the chip at its closest price, and the price in the
 * first franchise that has it. With every franchise chosen, the closest price there is. Empty when only clearing
 * both would show a Pack.
 */
export function nearestChoices(packs: readonly Pack[], chip: string, price?: number): FilterChoice[] {
  if (price === undefined) return [];
  if (chip === ALL.id) {
    const near = closest(packs, price);
    return near ? [{ chip: ALL.id, price: near.price, pack: near }] : [];
  }
  const choices: FilterChoice[] = [];
  const sameChip = closest(filterPacks(packs, chip), price);
  if (sameChip) choices.push({ chip, price: sameChip.price, pack: sameChip });
  const samePrice = packs.find((p) => p.price === price && p.category.chip !== chip);
  if (samePrice) choices.push({ chip: samePrice.category.chip, price, pack: samePrice });
  return choices;
}
