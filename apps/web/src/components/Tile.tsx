import type { ReactNode } from "react";
import { SkLine } from "./Skeletons";

/** A rounded tile: a small label over a large value, and a chip on the right when there is one. */
export function Tile({
  label,
  value,
  chip,
  wide,
  tone,
  info,
  loading,
  below,
}: {
  label: string;
  value: ReactNode;
  chip?: ReactNode;
  /** Spans the whole row instead of half of it. */
  wide?: boolean;
  tone?: "profit" | "loss";
  /** An info button beside the label, for the sentence that explains this figure. */
  info?: ReactNode;
  /** The figure is still being read: a shimmer of its size instead of the value. */
  loading?: boolean;
  /** A second reading under the value, the tile's full width (a countdown). */
  below?: ReactNode;
}) {
  return (
    <div className={`${wide ? "stat-tile wide" : "stat-tile"}${tone ? ` tone-${tone}` : ""}`}>
      <span className="stat-label">
        {label}
        {info}
      </span>
      <span className="stat-value">{loading ? <SkLine width="70%" className="sk-value" /> : value}</span>
      {chip ? <span className="stat-chip">{chip}</span> : null}
      {below ? <span className="stat-below">{below}</span> : null}
    </div>
  );
}
