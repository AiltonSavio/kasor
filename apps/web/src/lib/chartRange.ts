import type { Side } from "./borrow";

export type ChartRange = {
  lo: number;
  hi: number;
  liquidation: {
    price: number;
    pinned?: "top" | "bottom";
    distancePct: number;
    direction: "above" | "below";
  };
};

const toUsd = (micro: bigint) => Number(micro) / 1_000_000;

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
  const span = Math.max(pathHi - pathLo, mark * 0.002);
  const pad = span * 0.18;
  const centre = (span - (pathHi - pathLo)) / 2;
  let lo = pathLo - centre - pad;
  let hi = pathHi + centre + pad;
  const distancePct = Math.round((Math.abs(liq - mark) / mark) * 100);
  const direction = liq < mark ? "below" : "above";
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
