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
