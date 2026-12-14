import { lazy, type ReactNode, Suspense } from "react";
import type { Ribbon } from "@/lib/ribbon";
import { BackToCards } from "./BackToCards";
import { Floor } from "./Floor";

const TickerRing = lazy(() => import("./TickerRing").then((m) => ({ default: m.TickerRing })));

export function Stage({
  children,
  badge,
  compact,
  back,
  card,
  ribbon,
}: {
  children: ReactNode;
  /** The Card on the stage: its ribbon carries the token it was bought through. */
  card?: string;
  /** Fixed words for the ribbon (a fixture): no read is made. */
  ribbon?: Ribbon;
  badge?: ReactNode;
  compact?: boolean;
  back?: boolean;
}) {
  return (
    <div className={compact ? "stage compact" : "stage"}>
      <Floor />
      {back ? <BackToCards className="stage-back" /> : null}
      <div className={compact ? "stage-slab" : "stage-slab has-ring"}>
        {children}
        {badge}
        {compact ? null : (
          <Suspense fallback={null}>
            <TickerRing from={card ? { card } : { destination: null }} ribbon={ribbon} />
          </Suspense>
        )}
      </div>
    </div>
  );
}
