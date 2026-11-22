import type { ReactNode } from "react";
import { Floor } from "./Floor";
import { Ribbon } from "./Ribbon";

/** The scene on every screen: floor, ribbon behind the top of the slab, the slab (children), badge on its corner. */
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
      <Ribbon />
      <div className="stage-slab">
        {children}
        {badge}
      </div>
    </div>
  );
}
