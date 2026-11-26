import type { ReactNode } from "react";
import { BackToCards } from "./BackToCards";
import { Floor } from "./Floor";
import { TickerRing } from "./TickerRing";

/** The scene on every screen: floor, the slab (children) with the ticker ring circling it, badge on its corner. */
export function Stage({
  children,
  badge,
  compact,
  back,
}: {
  children: ReactNode;
  badge?: ReactNode;
  compact?: boolean;
  /** A back arrow to Your Cards in the corner, on a Card's own screens. */
  back?: boolean;
}) {
  return (
    <div className={compact ? "stage compact" : "stage"}>
      <Floor />
      {back ? <BackToCards className="stage-back" /> : null}
      <div className={compact ? "stage-slab" : "stage-slab has-ring"}>
        {children}
        {badge}
        {compact ? null : <TickerRing />}
      </div>
    </div>
  );
}
