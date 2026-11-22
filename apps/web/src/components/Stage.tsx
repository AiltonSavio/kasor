import type { ReactNode } from "react";
import { Floor } from "./Floor";
import { Ribbon } from "./Ribbon";

/** The scene on every screen: floor, ribbon behind the top of the slab, the slab (children), badge on its corner. */
export function Stage({ children, badge }: { children: ReactNode; badge?: ReactNode }) {
  return (
    <div className="stage">
      <Floor />
      <Ribbon />
      <div className="stage-slab">
        {children}
        {badge}
      </div>
    </div>
  );
}
