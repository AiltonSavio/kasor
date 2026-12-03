import { glowClass, type PositionState } from "@/lib/position";
import { CardImage } from "./CardImage";
import { TickerRing } from "./TickerRing";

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
      {ring ? <TickerRing /> : null}
    </div>
  );
}
