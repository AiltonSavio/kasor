import { BRASS, cardsIcon } from "./cardsIcon";
import { circle, type IconShape } from "./categoryIcon";
import type { Tab } from "./navigation";

const f = (v: number) => Number(v.toFixed(2));
const rrect = (x: number, y: number, w: number, h: number, r: number) =>
  `M${f(x + r)} ${f(y)}H${f(x + w - r)}A${r} ${r} 0 0 1 ${f(x + w)} ${f(y + r)}V${f(y + h - r)}A${r} ${r} 0 0 1 ${f(x + w - r)} ${f(y + h)}H${f(x + r)}A${r} ${r} 0 0 1 ${f(x)} ${f(y + h - r)}V${f(y + r)}A${r} ${r} 0 0 1 ${f(x + r)} ${f(y)}Z`;

/** Home: a house with a brass door. */
const houseIcon = (): IconShape[] => [
  { d: "M30 114L120 38L210 114", kind: "line" },
  { d: "M58 96V196A12 12 0 0 0 70 208H170A12 12 0 0 0 182 196V96", kind: "line" },
  { d: rrect(100, 146, 40, 62, 6), kind: "accent", colour: BRASS },
  { d: "M100 208V152A6 6 0 0 1 106 146H134A6 6 0 0 1 140 152V208", kind: "line" },
];

/** Tokens: a coin in front of another, the front one with a brass centre. The back coin is the arc left showing. */
const coinsIcon = (): IconShape[] => [
  { d: "M160.68 159.13A66 66 0 1 0 85.32 80.87", kind: "line" },
  { d: circle(96, 146, 30), kind: "accent", colour: BRASS },
  { d: circle(96, 146, 66), kind: "line" },
  { d: circle(96, 146, 30), kind: "line" },
];

/** Your communities, the owner's place for a token's pages: a storefront under a brass awning. */
const storeIcon = (): IconShape[] => [
  { d: "M46 60H194L212 104H28Z", kind: "accent", colour: BRASS },
  { d: "M46 60H194L212 104H28Z", kind: "line" },
  { d: "M48 104V204H192V104", kind: "line" },
  { d: "M100 204V156A6 6 0 0 1 106 150H134A6 6 0 0 1 140 156V204", kind: "line" },
  { d: "M26 204H214", kind: "line" },
];

export const NAV_ICON: Record<Tab, { id: string; shapes: () => IconShape[] }> = {
  home: { id: "house", shapes: houseIcon },
  tokens: { id: "coins", shapes: coinsIcon },
  cards: { id: "slab", shapes: cardsIcon },
  communities: { id: "store", shapes: storeIcon },
};
