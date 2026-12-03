import type { ReactNode } from "react";
import { SkLine } from "./Skeletons";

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
  wide?: boolean;
  tone?: "profit" | "loss";
  info?: ReactNode;
  loading?: boolean;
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
