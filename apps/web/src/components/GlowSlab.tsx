import { lazy, Suspense } from "react";
import type { RibbonFrom } from "@/lib/data/ribbon";
import { glowClass, type PositionState } from "@/lib/position";
import { CardImage } from "./CardImage";

/** The price ring, drawn only around a Card on its own screen: a list of Cards does not load it. */
const TickerRing = lazy(() => import("./TickerRing").then((m) => ({ default: m.TickerRing })));

export function GlowSlab({
  card,
  url,
  name,
  state,
  className = "",
  ribbonFrom,
  hero = false,
}: {
  card: string;
  url?: string;
  name: string;
  state?: PositionState;
  className?: string;
  /** The ribbon round the Card, and where it learns its token; no ribbon without it. */
  ribbonFrom?: RibbonFrom;
  hero?: boolean;
}) {
  return (
    <div
      className={`glow-slab ${glowClass(state)} ${ribbonFrom ? "has-ring" : ""} ${className}`.trim()}
      data-vt-hero={hero ? "" : undefined}
    >
      <CardImage card={card} url={url} name={name} />
      {ribbonFrom ? (
        <Suspense fallback={null}>
          <TickerRing from={ribbonFrom} />
        </Suspense>
      ) : null}
    </div>
  );
}
