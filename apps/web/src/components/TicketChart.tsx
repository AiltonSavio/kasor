import { formatUsdc } from "@/lib/money";

type Point = { time: number; price: bigint };

const W = 440;
const H = 120;

/** A market's price over the chosen range as an area line, green when it ended higher than it began and red when lower, with its high and low in words. */
export function TicketChart({ points, label }: { points: Point[]; label: string }) {
  if (points.length < 2)
    return <p className="muted ticket-chart-empty">The price history could not be read.</p>;
  const prices = points.map((p) => Number(p.price));
  const lo = Math.min(...prices);
  const hi = Math.max(...prices);
  const span = hi - lo || 1;
  const t0 = points[0]?.time ?? 0;
  const t1 = points[points.length - 1]?.time ?? 1;
  const x = (t: number) => ((t - t0) / Math.max(t1 - t0, 1)) * W;
  const y = (v: number) => 8 + (1 - (v - lo) / span) * (H - 16);
  const line = points.map((p) => `${x(p.time).toFixed(1)},${y(Number(p.price)).toFixed(1)}`).join(" ");
  const up = Number(points[points.length - 1]?.price ?? 0n) >= Number(points[0]?.price ?? 0n);
  const tone = up ? "profit" : "loss";
  return (
    <figure className="ticket-chart">
      <svg viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none" role="img" aria-label={label}>
        <defs>
          <linearGradient id={`fill-${tone}`} x1="0" x2="0" y1="0" y2="1">
            <stop offset="0" stopColor={up ? "#3ddc84" : "#ff5d5d"} stopOpacity="0.35" />
            <stop offset="1" stopColor={up ? "#3ddc84" : "#ff5d5d"} stopOpacity="0" />
          </linearGradient>
        </defs>
        <polygon points={`0,${H} ${line} ${W},${H}`} fill={`url(#fill-${tone})`} />
        <polyline points={line} fill="none" className={`ticket-line tone-${tone}`} />
      </svg>
      <figcaption className="muted ticket-chart-caption">
        High {formatUsdc(BigInt(Math.round(hi)))} · Low {formatUsdc(BigInt(Math.round(lo)))}
      </figcaption>
    </figure>
  );
}
