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
