import type { ReactNode } from "react";

/** A rounded tile: a small label over a large value, and a chip on the right when there is one. */
export function Tile({
  label,
  value,
  chip,
  wide,
  tone,
  info,
}: {
  label: string;
  value: ReactNode;
  chip?: ReactNode;
  /** Spans the whole row instead of half of it. */
  wide?: boolean;
  tone?: "profit" | "loss";
  /** An info button beside the label, for the sentence that explains this figure. */
  info?: ReactNode;
}) {
  return (
    <div className={`${wide ? "stat-tile wide" : "stat-tile"}${tone ? ` tone-${tone}` : ""}`}>
      <span className="stat-label">
        {label}
        {info}
      </span>
      <span className="stat-value">{value}</span>
      {chip ? <span className="stat-chip">{chip}</span> : null}
    </div>
  );
}
