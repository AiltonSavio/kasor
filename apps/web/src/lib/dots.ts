export type Dot = { index: number; size: "full" | "small" | "tiny" };

/**
 * Which dots the carousel shows: one per pack while they fit, otherwise `max` of them centred on the chosen pack. When more
 * packs lie beyond an edge, the edge dot is tiny and the next one small, so the row says "more this way" without counting.
 */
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
