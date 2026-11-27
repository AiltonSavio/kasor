/**
 * Round 28 options for the header's Your Cards icon, in the chip icons' two tones (`categoryIcon.ts`): the outline in
 * `currentColor`, one brass accent. A 240 view like the chip icons, so it reads at 16-18 px with the same stroke.
 */
import type { IconShape } from "./categoryIcon";
import { SEAL_EDGE, SEAL_K, SEAL_VIEW } from "./seal";

export type CardsIconOption = "slab" | "stack" | "seal";

const ACCENT = "#C9A55C";
const f = (v: number) => Number(v.toFixed(2));

/** A rounded rectangle. */
const rrect = (x: number, y: number, w: number, h: number, r: number) =>
  `M${f(x + r)} ${f(y)}H${f(x + w - r)}A${r} ${r} 0 0 1 ${f(x + w)} ${f(y + r)}V${f(y + h - r)}A${r} ${r} 0 0 1 ${f(x + w - r)} ${f(y + h)}H${f(x + r)}A${r} ${r} 0 0 1 ${f(x)} ${f(y + h - r)}V${f(y + r)}A${r} ${r} 0 0 1 ${f(x + r)} ${f(y)}Z`;

/** A path moved and scaled: absolute M, L, H, V, Q, A and Z only (what the seal and these shapes use). */
export function placePath(d: string, dx: number, dy: number, s: number): string {
  return d.replace(/([MLHVQAZ])([^MLHVQAZ]*)/g, (_, cmd: string, args: string) => {
    const n = args
      .trim()
      .split(/[\s,]+/)
      .filter(Boolean)
      .map(Number);
    if (cmd === "Z") return "Z";
    if (cmd === "H") return `H${n.map((v) => f(v * s + dx)).join(" ")}`;
    if (cmd === "V") return `V${n.map((v) => f(v * s + dy)).join(" ")}`;
    if (cmd === "A") {
      const out: number[] = [];
      for (let i = 0; i + 7 <= n.length; i += 7) {
        const [rx = 0, ry = 0, rot = 0, large = 0, sweep = 0, x = 0, y = 0] = n.slice(i, i + 7);
        out.push(f(rx * s), f(ry * s), rot, large, sweep, f(x * s + dx), f(y * s + dy));
      }
      return `A${out.join(" ")}`;
    }
    return `${cmd}${n.map((v, i) => f(i % 2 === 0 ? v * s + dx : v * s + dy)).join(" ")}`;
  });
}

/** A graded slab: the case, its label strip at the top in brass, the card's window below. */
function slab(): IconShape[] {
  return [
    { d: rrect(78, 38, 84, 30, 6), kind: "accent", colour: ACCENT },
    { d: rrect(58, 18, 124, 204, 18), kind: "line" },
    { d: rrect(78, 38, 84, 30, 6), kind: "line" },
    { d: rrect(78, 86, 84, 116, 8), kind: "line" },
  ];
}

/** Three cards stacked, each offset up and to the right, the front one in brass: the back cards show their top and side. */
function stack(): IconShape[] {
  const at = (k: number) => rrect(52 + 22 * k, 72 - 22 * k, 104, 146, 12);
  return [
    { d: at(2), kind: "line" },
    { d: at(1), kind: "accent", colour: "#11161C" },
    { d: at(1), kind: "line" },
    { d: at(0), kind: "accent", colour: ACCENT },
    { d: at(0), kind: "line" },
  ];
}

/** A slab whose card window holds the Kasor seal (brass, its K cut out), the label strip above it. */
function sealSlab(): IconShape[] {
  const size = 92;
  const s = size / SEAL_VIEW;
  const dx = 120 - size / 2;
  const dy = 148 - size / 2;
  return [
    { d: rrect(58, 18, 124, 204, 18), kind: "line" },
    { d: rrect(78, 38, 84, 30, 6), kind: "line" },
    {
      d: `${placePath(SEAL_EDGE, dx, dy, s)}${placePath(SEAL_K, dx, dy, s)}`,
      kind: "accent-knock",
      colour: ACCENT,
    },
  ];
}

export const CARDS_ICONS: Record<CardsIconOption, () => IconShape[]> = { slab, stack, seal: sealSlab };

/** The option from the build's setting (`NEXT_PUBLIC_CARDS_ICON`), or none for today's icon. */
export function cardsIconOption(setting = process.env.NEXT_PUBLIC_CARDS_ICON): CardsIconOption | undefined {
  return setting === "slab" || setting === "stack" || setting === "seal" ? setting : undefined;
}
