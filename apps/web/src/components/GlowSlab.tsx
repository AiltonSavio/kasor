import { lazy, Suspense } from "react";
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
  ring = false,
  hero = false,
}: {
  card: string;
  url?: string;
  name: string;
  state?: PositionState;
  className?: string;
  ring?: boolean;
  hero?: boolean;
}) {
  return (
    <div
      className={`glow-slab ${glowClass(state)} ${ring ? "has-ring" : ""} ${className}`.trim()}
      data-vt-hero={hero ? "" : undefined}
    >
      <CardImage card={card} url={url} name={name} />
      {ring ? (
        <Suspense fallback={null}>
          <TickerRing card={card} />
        </Suspense>
      ) : null}
    </div>
  );
}
