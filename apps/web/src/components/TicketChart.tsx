import type { ChartLoad } from "@/lib/chartLoad";
import { ChartSkeleton } from "./Skeletons";

const W = 440;
const H = 120;

/** A market's price over the chosen range as an area line, green when it ended higher than it began and red when lower. */
export function TicketChart({ chart, label }: { chart: ChartLoad; label: string }) {
  if (chart.status === "loading") {
    // The chart already on screen stays, dimmed, under the shimmer while the new range or market is read.
    return chart.previous ? (
      <div className="sk-stale">
        <ChartDrawing points={chart.previous} label={label} />
        <ChartSkeleton overlay />
      </div>
    ) : (
      <ChartSkeleton />
    );
  }
  if (chart.status === "failed") {
    return (
      <div className="ticket-chart sk-chart">
        <p className="muted ticket-chart-empty">The price history could not be read.</p>
      </div>
    );
  }
  return <ChartDrawing points={chart.points} label={label} reveal />;
}

function ChartDrawing({
  points,
  label,
  reveal,
}: {
  points: { time: number; price: bigint }[];
  label: string;
  /** The line draws in from the left when a new chart arrives. */
  reveal?: boolean;
}) {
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
    <figure className={reveal ? "ticket-chart chart-reveal" : "ticket-chart"}>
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
    </figure>
  );
}
