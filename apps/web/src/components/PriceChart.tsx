import type { Side } from "@/lib/borrow";
import { chartRange } from "@/lib/chartRange";
import type { MarketKey } from "@/lib/markets";
import { formatUsdc } from "@/lib/money";
import type { PositionState } from "@/lib/position";

type Point = { time: number; price: bigint };

const W = 440;
const H = 128;
const PAD = 8;

/**
 * The market's price since the position's entry, with dashed lines at the entry price and at the liquidation price and a dot
 * at the mark, each named in a legend under the chart (13 px, no label sits on a line). The price is Coinbase's.
 */
export function PriceChart({
  points,
  entry,
  mark,
  liquidation,
  state,
  side,
  market,
}: {
  points: Point[];
  entry: bigint;
  mark: bigint;
  liquidation: bigint;
  state: PositionState;
  side: Side;
  market: MarketKey;
}) {
  const range = chartRange({ prices: points.map((p) => p.price), entry, mark, liquidation, side });
  const span = range.hi - range.lo || 1;
  const y = (v: bigint) => PAD + (1 - (Number(v) / 1_000_000 - range.lo) / span) * (H - 2 * PAD);
  const liqY =
    range.liquidation.pinned === "bottom"
      ? H - PAD
      : range.liquidation.pinned === "top"
        ? PAD
        : y(liquidation);
  const t0 = points[0]?.time ?? 0;
  const t1 = points[points.length - 1]?.time ?? 1;
  const x = (t: number) => PAD + ((t - t0) / Math.max(t1 - t0, 1)) * (W - 2 * PAD);
  const line = points.map((p) => `${x(p.time).toFixed(1)},${y(p.price).toFixed(1)}`).join(" ");
  const last = points[points.length - 1];

  return (
    <figure className="chart">
      {points.length >= 2 ? (
        <svg
          viewBox={`0 0 ${W} ${H}`}
          preserveAspectRatio="none"
          className="chart-svg"
          role="img"
          aria-label={`${market} price since entry`}
        >
          <line x1={PAD} x2={W - PAD} y1={y(entry)} y2={y(entry)} className="chart-entry" />
          <line x1={PAD} x2={W - PAD} y1={liqY} y2={liqY} className="chart-liq" />
          <polyline points={line} fill="none" className={`chart-line chart-${state}`} />
          {last ? (
            <circle cx={x(last.time)} cy={y(mark)} r="4.5" className={`chart-dot chart-${state}`} />
          ) : null}
        </svg>
      ) : (
        <p className="muted chart-empty">The price history since entry could not be read.</p>
      )}
      <figcaption className="chart-legend">
        <span>
          <i className="swatch swatch-entry" aria-hidden="true" /> Entry {formatUsdc(entry)}
        </span>
        <span>
          <i className={`swatch swatch-dot swatch-${state}`} aria-hidden="true" /> Mark {formatUsdc(mark)}
        </span>
        <span className="liq-label">
          <i className="swatch swatch-liq" aria-hidden="true" /> Liquidation {formatUsdc(liquidation)} ·{" "}
          {range.liquidation.distancePct}% {range.liquidation.direction}
        </span>
      </figcaption>
    </figure>
  );
}
