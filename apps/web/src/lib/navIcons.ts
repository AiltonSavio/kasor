/**
 * The navigation's icons, in the chip icons' two tones (`categoryIcon.ts`): the outline in `currentColor` and one brass
 * accent, in the same 240 view. Plain drawings until the tab bar's look is picked (ticket 96).
 */
import { cardsIcon } from "./cardsIcon";
import { circle, type IconShape } from "./categoryIcon";
import type { Tab } from "./navigation";

const BRASS = "#C9A55C";

/** A sealed pack: its crimped top edge, the pouch and the seal on its face. */
const packIcon = (): IconShape[] => [
  { d: circle(120, 138, 26), kind: "accent", colour: BRASS },
  {
    d: "M62 52L84 30L102 52L120 30L138 52L156 30L178 52V196A18 18 0 0 1 160 214H80A18 18 0 0 1 62 196Z",
    kind: "line",
  },
  { d: "M62 76H178", kind: "line" },
];

/** A market's line climbing to where it stands now. */
const chartIcon = (): IconShape[] => [
  { d: "M34 30V206H212", kind: "line" },
  { d: "M70 164L112 118L144 142L186 78", kind: "line" },
  { d: circle(186, 78, 20), kind: "accent", colour: BRASS },
];

export const NAV_ICON: Record<Tab, { id: string; shapes: () => IconShape[] }> = {
  packs: { id: "pack", shapes: packIcon },
  predictions: { id: "chart", shapes: chartIcon },
  cards: { id: "slab", shapes: cardsIcon },
};
