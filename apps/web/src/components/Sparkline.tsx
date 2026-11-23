import type { PositionState } from "@/lib/position";

/** A small line of a position's profit since entry, drawn in the state's colour (green, red, or muted when flat). */
export function Sparkline({
  values,
  state,
  width = 96,
  height = 36,
}: {
  values: number[];
  state: PositionState;
  width?: number;
  height?: number;
}) {
  if (values.length < 2) return <span className="spark-empty" style={{ width, height }} aria-hidden="true" />;
  const min = Math.min(...values);
  const max = Math.max(...values);
  const span = max - min || 1;
  const points = values
    .map(
      (v, i) =>
        `${((i / (values.length - 1)) * width).toFixed(1)},${(height - 2 - ((v - min) / span) * (height - 4)).toFixed(1)}`,
    )
    .join(" ");
  return (
    <svg
      className={`spark spark-${state}`}
      width={width}
      height={height}
      viewBox={`0 0 ${width} ${height}`}
      aria-hidden="true"
    >
      <polyline
        points={points}
        fill="none"
        stroke="currentColor"
        strokeWidth="2"
        strokeLinejoin="round"
        strokeLinecap="round"
      />
    </svg>
  );
}
