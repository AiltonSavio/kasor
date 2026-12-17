import { BRASS, cardsIcon } from "./cardsIcon";
import { circle, type IconShape } from "./categoryIcon";
import type { Tab } from "./navigation";

const packIcon = (): IconShape[] => [
  { d: circle(120, 138, 26), kind: "accent", colour: BRASS },
  {
    d: "M62 52L84 30L102 52L120 30L138 52L156 30L178 52V196A18 18 0 0 1 160 214H80A18 18 0 0 1 62 196Z",
    kind: "line",
  },
  { d: "M62 76H178", kind: "line" },
];

/** A coin in the Pack icon's hand: the outline, with the brass disc the Pack carries as its seal. */
const coinIcon = (): IconShape[] => [
  { d: circle(120, 120, 40), kind: "accent", colour: BRASS },
  { d: circle(120, 120, 92), kind: "line" },
  { d: circle(120, 120, 40), kind: "line" },
];
/** Kasor's list of tokens: three ranked rows, the first led by the brass coin. */
const listIcon = (): IconShape[] => [
  { d: circle(66, 62, 22), kind: "accent", colour: BRASS },
  { d: circle(66, 62, 22), kind: "line" },
  { d: circle(66, 120, 22), kind: "line" },
  { d: circle(66, 178, 22), kind: "line" },
  { d: "M114 62H198M114 120H178M114 178H158", kind: "line" },
];
export const NAV_ICON: Record<Tab, { id: string; shapes: () => IconShape[] }> = {
  packs: { id: "pack", shapes: packIcon },
  tokens: { id: "list", shapes: listIcon },
  cards: { id: "slab", shapes: cardsIcon },
  communities: { id: "coin", shapes: coinIcon },
};
