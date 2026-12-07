import { lazy, type ReactNode, Suspense } from "react";
import { BackToCards } from "./BackToCards";
import { Floor } from "./Floor";

const TickerRing = lazy(() => import("./TickerRing").then((m) => ({ default: m.TickerRing })));

export function Stage({
  children,
  badge,
  compact,
  back,
}: {
  children: ReactNode;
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
            <TickerRing />
          </Suspense>
        )}
      </div>
    </div>
  );
}
