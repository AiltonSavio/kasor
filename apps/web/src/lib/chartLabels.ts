export const CHART_PX = 150;
const LABEL_PX = 17;
const BELOW_GAP_PX = 3;

export type LabelPlace = { side: "above" | "below"; lift: number };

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
