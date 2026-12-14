import type { Pack } from "../packs";

/** How many Card photos stand beside the finder's search. */
export const SLABS_SHOWN = 4;
/** The finder shows itself after this long even when its trends or photos have not arrived. */
export const FINDER_WAIT_MS = 3000;

/** Numbers in [0, 1) that follow from one seed, so a visit's picks hold still across its renders. */
export function seededRandom(seed: number): () => number {
  let state = Math.floor(seed * 2 ** 32) >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 2 ** 32;
  };
}

const pick = <T>(from: readonly T[], random: () => number): T | undefined =>
  from[Math.floor(random() * from.length)];

/** One Pack from each of up to four franchises, the franchises and the Packs drawn by `random`. */
export function slabPacks(packs: readonly Pack[], random: () => number): string[] {
  const byFranchise = new Map<string, string[]>();
  for (const pack of packs) {
    const codes = byFranchise.get(pack.category.id) ?? [];
    codes.push(pack.code);
    byFranchise.set(pack.category.id, codes);
  }
  const franchises = [...byFranchise.values()];
  for (let i = franchises.length - 1; i > 0; i--) {
    const j = Math.floor(random() * (i + 1));
    const held = franchises[i] as string[];
    franchises[i] = franchises[j] as string[];
    franchises[j] = held;
  }
  return franchises.slice(0, SLABS_SHOWN).flatMap((codes) => pick(codes, random) ?? []);
}

/** One photo of each Pack's listed Cards, drawn by `random`; a Pack with none gives none. */
export function slabPhotos(photosByPack: readonly (readonly string[])[], random: () => number): string[] {
  return photosByPack.flatMap((photos) => pick(photos, random) ?? []);
}
