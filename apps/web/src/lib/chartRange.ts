import type { Side } from "./borrow";

export type ChartRange = {
  /** Dollars, the chart's bottom and top. */
  lo: number;
  hi: number;
  liquidation: {
    price: number;
    /** Set when the liquidation price lies outside the range: its dashed line sits on that edge. */
    pinned?: "top" | "bottom";
    /** How far it is from the mark, in whole percent of the mark. */
    distancePct: number;
    direction: "above" | "below";
  };
};

const toUsd = (micro: bigint) => Number(micro) / 1_000_000;

/**
 * The chart's range: the price path and the entry line with a little padding, so a move of a fraction of a percent still
 * fills the chart. The mark and the entry always sit inside. A liquidation price outside the range is pinned to the edge
 * on its side with its distance from the mark; one inside it is drawn at its true height and the range grows to hold it.
 */
export function chartRange(input: {
  prices: bigint[];
  entry: bigint;
  mark: bigint;
  liquidation: bigint;
  side: Side;
}): ChartRange {
  const path = [...input.prices, input.entry, input.mark].map(toUsd);
  const liq = toUsd(input.liquidation);
  const mark = toUsd(input.mark);
  const pathLo = Math.min(...path);
  const pathHi = Math.max(...path);
  // A flat path still needs a span: two tenths of a percent of the price, centred.
  const span = Math.max(pathHi - pathLo, mark * 0.002);
  const pad = span * 0.18;
  const centre = (span - (pathHi - pathLo)) / 2;
  let lo = pathLo - centre - pad;
  let hi = pathHi + centre + pad;
  const distancePct = Math.round((Math.abs(liq - mark) / mark) * 100);
  const direction = liq < mark ? "below" : "above";
  // Near enough to draw honestly: within a few spans of the path, the range grows to hold the line.
  const near = liq >= lo - span * 2 && liq <= hi + span * 2;
  if (near) {
    if (liq < lo) lo = liq - pad;
    if (liq > hi) hi = liq + pad;
    return { lo, hi, liquidation: { price: liq, distancePct, direction } };
  }
  return {
    lo,
    hi,
    liquidation: { price: liq, pinned: liq < mark ? "bottom" : "top", distancePct, direction },
  };
}
