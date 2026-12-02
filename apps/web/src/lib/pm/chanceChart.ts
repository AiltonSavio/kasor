/** A point of a market's Yes price over time: unix seconds and a price from 0 to 1. */
export type ChancePoint = { at: number; yes: number };

/** The line from `from` on: the price that held when the window opens, then every point after it. */
export function windowed(line: readonly ChancePoint[], from: number): ChancePoint[] {
  const before = line.filter((p) => p.at <= from).at(-1);
  const inside = line.filter((p) => p.at > from);
  return before && before.at < from
    ? [{ at: from, yes: before.yes }, ...inside]
    : [...(before ? [before] : []), ...inside];
}

/** The line as an SVG path of steps: each price flat until the next one. */
export function stepPath(
  line: readonly ChancePoint[],
  x: (at: number) => number,
  y: (yes: number) => number,
): string {
  const [first, ...rest] = line;
  if (!first) return "";
  const r = (n: number) => Math.round(n * 10) / 10;
  return `M${r(x(first.at))} ${r(y(first.yes))}${rest.map((p) => `H${r(x(p.at))}V${r(y(p.yes))}`).join("")}`;
}

/** The axis ticks around the prices: whole steps of 10% (25% for a wide range), never past 0 or 100%. */
export function chanceTicks(min: number, max: number): number[] {
  const round = (n: number) => Math.round(n * 100) / 100;
  for (const step of [0.1, 0.25]) {
    const lo = Math.max(0, Math.floor(round((min - 0.05) / step)) * step);
    const hi = Math.min(1, Math.ceil(round((max + 0.05) / step)) * step);
    const count = Math.round((hi - lo) / step) + 1;
    if (count <= 6 || step === 0.25) return Array.from({ length: count }, (_, i) => round(lo + i * step));
  }
  return [0, 0.5, 1];
}
