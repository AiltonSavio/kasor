import type { ReactNode } from "react";
import { Floor } from "./Floor";
import { TickerRing } from "./TickerRing";

/** The scene on every screen: floor, the slab (children) with the ticker ring circling it, badge on its corner. */
export function Stage({
  children,
  badge,
  compact,
}: {
  children: ReactNode;
  badge?: ReactNode;
  compact?: boolean;
}) {
  return (
    <div className={compact ? "stage compact" : "stage"}>
      <Floor />
      <div className={compact ? "stage-slab" : "stage-slab has-ring"}>
        {children}
        {badge}
        {compact ? null : <TickerRing />}
      </div>
    </div>
  );
}
