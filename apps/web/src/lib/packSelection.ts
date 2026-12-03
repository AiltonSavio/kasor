import { chipFromQuery, filterPacks } from "./packFilter";
import type { Pack } from "./packs";

export function rippedFrom(list: readonly Pack[], code: string | undefined): Pack | undefined {
  return code ? list.find((p) => p.code === code) : undefined;
}

export function chosenPack(list: readonly Pack[], code: string | undefined, at = 0): Pack | undefined {
  return list.find((p) => p.code === code) ?? list[Math.min(Math.max(at, 0), list.length - 1)];
}

export function firstChoice(
  list: readonly Pack[],
  chipParam: string | null | undefined,
  lastPack: string | undefined,
): { chip: string; selected: string | undefined } {
  const chip = chipFromQuery(chipParam);
  const shown = filterPacks(list, chip);
  return { chip, selected: shown.some((p) => p.code === lastPack) ? lastPack : undefined };
}
