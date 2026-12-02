/**
 * The navigation's Your Cards icon: a graded slab, its label strip in brass. The chip icons' two tones (`categoryIcon.ts`): the
 * outline in `currentColor`, one accent, in the same 240 view, so it reads at 16 px with the same stroke. Round 28 also drew a
 * stack of cards and a slab holding the seal; the slab is the default until Ailton picks.
 */
import type { IconShape } from "./categoryIcon";

const f = (v: number) => Number(v.toFixed(2));

/** A rounded rectangle. */
const rrect = (x: number, y: number, w: number, h: number, r: number) =>
  `M${f(x + r)} ${f(y)}H${f(x + w - r)}A${r} ${r} 0 0 1 ${f(x + w)} ${f(y + r)}V${f(y + h - r)}A${r} ${r} 0 0 1 ${f(x + w - r)} ${f(y + h)}H${f(x + r)}A${r} ${r} 0 0 1 ${f(x)} ${f(y + h - r)}V${f(y + r)}A${r} ${r} 0 0 1 ${f(x + r)} ${f(y)}Z`;

/** The icons' one accent. */
export const BRASS = "#C9A55C";

/** The slab: the case, its label strip at the top in brass, the card's window below. */
export const cardsIcon = (): IconShape[] => [
  { d: rrect(78, 38, 84, 30, 6), kind: "accent", colour: BRASS },
  { d: rrect(58, 18, 124, 204, 18), kind: "line" },
  { d: rrect(78, 38, 84, 30, 6), kind: "line" },
  { d: rrect(78, 86, 84, 116, 8), kind: "line" },
];
