export type ChancePoint = { at: number; yes: number };

export function windowed(line: readonly ChancePoint[], from: number): ChancePoint[] {
  const before = line.filter((p) => p.at <= from).at(-1);
  const inside = line.filter((p) => p.at > from);
  return before && before.at < from
    ? [{ at: from, yes: before.yes }, ...inside]
    : [...(before ? [before] : []), ...inside];
}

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
