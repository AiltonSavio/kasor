import { CATEGORIES, MIXED, type Pack } from "./packs";

/** Every category a chip can name: the franchises, then Mixed. */
const CHIP_CATEGORIES = [...CATEGORIES, MIXED];

export type Chip = { id: string; label: string };
export const ALL: Chip = { id: "all", label: "All" };

/**
 * "All", then one chip per category among the packs, in the category table's order. A chosen chip with no pack right now
 * stays in the row at its place, so the row shows what is selected while the empty state says so.
 */
export function chipsFor(packs: readonly Pack[], chosen?: string): Chip[] {
  const present = new Set(packs.map((p) => p.category.chip));
  if (chosen && chosen !== ALL.id) present.add(chosen);
  const known = CHIP_CATEGORIES.filter((c) => present.has(c.chip)).map((c) => ({
    id: c.chip,
    label: c.label,
  }));
  const knownIds = new Set(known.map((c) => c.id));
  // A category the table does not know sorts after the known ones, as its packs do.
  const unknown = new Map<string, Chip>();
  for (const p of packs)
    if (!knownIds.has(p.category.chip))
      unknown.set(p.category.chip, { id: p.category.chip, label: p.category.label });
  return [ALL, ...known, ...unknown.values()];
}

/** The packs a chip shows, in the row's order. */
export function filterPacks(packs: readonly Pack[], chip: string): Pack[] {
  return chip === ALL.id ? [...packs] : packs.filter((p) => p.category.chip === chip);
}

/** The chip a `?c=` value names: any category in the table, offered right now or not; All for anything else. */
export function chipFromQuery(value: string | null | undefined): string {
  return value && CHIP_CATEGORIES.some((c) => c.chip === value) ? value : ALL.id;
}

/** After a chip change: the same pack when the new chip holds it, otherwise the chip's first pack. */
export function indexAfterChip(current: string | undefined, shown: readonly Pack[]): number {
  const i = current ? shown.findIndex((p) => p.code === current) : -1;
  return Math.max(0, i);
}

/** The label of a chip id, for the empty state ("No Lorcana packs right now"). */
export function chipLabel(id: string): string {
  return CHIP_CATEGORIES.find((c) => c.chip === id)?.label ?? ALL.label;
}
