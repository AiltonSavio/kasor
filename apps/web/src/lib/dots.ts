export type Dot = { index: number; size: "full" | "small" | "tiny" };

export function dotWindow(count: number, index: number, max = 7): Dot[] {
  if (count <= max) return Array.from({ length: count }, (_, i) => ({ index: i, size: "full" }));
  const start = Math.min(Math.max(index - Math.floor(max / 2), 0), count - max);
  return Array.from({ length: max }, (_, k): Dot => {
    const i = start + k;
    const fromEdge = Math.min(
      start > 0 ? k : Number.POSITIVE_INFINITY,
      start + max < count ? max - 1 - k : Number.POSITIVE_INFINITY,
    );
    return { index: i, size: i === index || fromEdge >= 2 ? "full" : fromEdge === 0 ? "tiny" : "small" };
  });
}
