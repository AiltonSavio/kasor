import type { Side } from "@/lib/borrow";
import { labelPlaces } from "@/lib/chartLabels";
import { chartRange } from "@/lib/chartRange";
import type { MarketKey } from "@/lib/markets";
import { formatUsdc } from "@/lib/money";
import type { PositionState } from "@/lib/position";

type Point = { time: number; price: bigint };

const W = 440;
const H = 128;
const PAD = 8;

/**
 * The market's price since the position's entry, with dashed lines at the mark, the entry price and the liquidation price
 * at the mark, a soft fill under the line, each dashed line named with its price at the right edge. A Phoenix position
 * Phoenix cannot liquidate on its own (its account's collateral covers it) has no liquidation line.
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
  liquidation: bigint | undefined;
  state: PositionState;
  side: Side;
  market: MarketKey;
}) {
  const range = chartRange({
    prices: points.map((p) => p.price),
    entry,
    mark,
    liquidation: liquidation ?? mark,
    side,
  });
  const span = range.hi - range.lo || 1;
  const y = (v: bigint) => PAD + (1 - (Number(v) / 1_000_000 - range.lo) / span) * (H - 2 * PAD);
  const liqY =
    range.liquidation.pinned === "bottom"
      ? H - PAD
      : range.liquidation.pinned === "top"
        ? PAD
        : y(liquidation ?? mark);
  const t0 = points[0]?.time ?? 0;
  const t1 = points[points.length - 1]?.time ?? 1;
  const x = (t: number) => PAD + ((t - t0) / Math.max(t1 - t0, 1)) * (W - 2 * PAD);
  const line = points.map((p) => `${x(p.time).toFixed(1)},${y(p.price).toFixed(1)}`).join(" ");

  const labels = [
    { key: "mark", name: "Mark", value: mark, top: y(mark) },
    { key: "entry", name: "Entry", value: entry, top: y(entry) },
    ...(liquidation === undefined
      ? []
      : [{ key: "liq", name: "Liquidation", value: liquidation, top: liqY }]),
  ];
  const places = labelPlaces(labels.map((l) => l.top / H));
  const tone = state === "flat" ? "flat" : state;
  const gradient = `chart-fill-${market}-${tone}`;
  const color = state === "loss" ? "#ff5d5d" : state === "profit" ? "#3ddc84" : "#c4bfb9";

  return (
    <figure className="chart">
      {points.length >= 2 ? (
        <div className="chart-plot">
          <svg
            viewBox={`0 0 ${W} ${H}`}
            preserveAspectRatio="none"
            className="chart-svg"
            role="img"
            aria-label={`${market} price since entry, entry ${formatUsdc(entry)}${liquidation === undefined ? ", no liquidation price" : `, liquidation ${formatUsdc(liquidation)}, ${range.liquidation.distancePct}% ${range.liquidation.direction}`}`}
          >
            <defs>
              <linearGradient id={gradient} x1="0" x2="0" y1="0" y2="1">
                <stop offset="0" stopColor={color} stopOpacity="0.4" />
                <stop offset="1" stopColor={color} stopOpacity="0" />
              </linearGradient>
            </defs>
            <polygon
              points={`${x(t0).toFixed(1)},${H} ${line} ${x(t1).toFixed(1)},${H}`}
              fill={`url(#${gradient})`}
            />
            <line x1={PAD} x2={W - PAD} y1={y(mark)} y2={y(mark)} className="chart-mark" />
            <line x1={PAD} x2={W - PAD} y1={y(entry)} y2={y(entry)} className="chart-entry" />
            {liquidation === undefined ? null : (
              <line x1={PAD} x2={W - PAD} y1={liqY} y2={liqY} className="chart-liq" />
            )}
            <polyline points={line} fill="none" className={`chart-line chart-${state}`} />
          </svg>
          {labels.map((l, i) => (
            <span
              key={l.key}
              className={`chart-label chart-label-${l.key}${places[i]?.side === "below" ? " chart-label-below" : ""}`}
              style={{
                top: `${(l.top / H) * 100}%`,
                ...(places[i]?.lift
                  ? { marginTop: `${places[i]?.side === "below" ? "" : "-"}${places[i]?.lift}px` }
                  : {}),
              }}
            >
              {l.name} {formatUsdc(l.value)}
            </span>
          ))}
        </div>
      ) : (
        <p className="muted chart-empty">The price history since entry could not be read.</p>
      )}
    </figure>
  );
}
