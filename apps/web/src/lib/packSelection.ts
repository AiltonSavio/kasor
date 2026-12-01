import { chipFromQuery, filterPacks } from "./packFilter";
import type { Pack } from "./packs";

/**
 * The pack the main page shows and rips: the machine the Player chose, by its code. A position in the list is not enough: the list
 * can be read again or lose a pack while the page is open, and the same position then names another machine. When the chosen
 * machine has gone, the pack now at its old position (`at`), or the first.
 */
/**
 * The pack a Card was ripped from, for "where this pull sits in its pack": the machine by its exact code, never another of the
 * same price or category (two $25 Pokémon machines have different value ranges).
 */
export function rippedFrom(list: readonly Pack[], code: string | undefined): Pack | undefined {
  return code ? list.find((p) => p.code === code) : undefined;
}

export function chosenPack(list: readonly Pack[], code: string | undefined, at = 0): Pack | undefined {
  return list.find((p) => p.code === code) ?? list[Math.min(Math.max(at, 0), list.length - 1)];
}

/**
 * The main page's first chip and pack, from the address's `?c=` and the last-pack cookie: the server's HTML and the browser's
 * first render both take it, so the page opens on the pack it keeps. The last pack only when the chip shows it; otherwise none,
 * and `chosenPack` gives the chip's first.
 */
export function firstChoice(
  list: readonly Pack[],
  chipParam: string | null | undefined,
  lastPack: string | undefined,
): { chip: string; selected: string | undefined } {
  const chip = chipFromQuery(chipParam);
  const shown = filterPacks(list, chip);
  return { chip, selected: shown.some((p) => p.code === lastPack) ? lastPack : undefined };
}
