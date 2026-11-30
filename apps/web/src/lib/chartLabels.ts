/** The chart's drawn height in pixels, and the height one label takes (12 px text on its line height). */
export const CHART_PX = 150;
const LABEL_PX = 17;
/** How far under its line a label's top sits (the stylesheet's translateY). */
const BELOW_GAP_PX = 3;

/** `lift` is how far a label moves from its line's side, in pixels: up for "above", down for "below". */
export type LabelPlace = { side: "above" | "below"; lift: number };

/**
 * Where each dashed line's label goes so that no two labels draw over each other. `tops` are the lines' heights as a fraction of
 * the chart (0 top, 1 bottom), in any order. A label sits just above its line; working up from the lowest line, a label that
 * would lie over the one below it is lifted (`lift`, in pixels) to sit on top of it. One that would then leave the chart at the
 * top goes under its line instead, and those are stacked downward, each pushed below the one above it.
 */
export function labelPlaces(tops: number[], chartPx: number = CHART_PX): LabelPlace[] {
  const places: LabelPlace[] = tops.map(() => ({ side: "above", lift: 0 }));
  const order = tops.map((_, i) => i).sort((a, b) => (tops[b] as number) - (tops[a] as number));
  let ceiling = Number.POSITIVE_INFINITY;
  for (const i of order) {
    const line = (tops[i] as number) * chartPx;
    const bottom = Math.min(line, ceiling);
    if (bottom - LABEL_PX < 0) {
      places[i] = { side: "below", lift: 0 };
      continue;
    }
    places[i] = { side: "above", lift: Math.round(line - bottom) };
    ceiling = bottom - LABEL_PX;
  }
  let floor = Number.NEGATIVE_INFINITY;
  for (const i of [...order].reverse()) {
    if (places[i]?.side !== "below") continue;
    const start = Math.max((tops[i] as number) * chartPx + BELOW_GAP_PX, floor);
    places[i] = { side: "below", lift: Math.round(start - (tops[i] as number) * chartPx - BELOW_GAP_PX) };
    floor = start + LABEL_PX;
  }
  return places;
}
