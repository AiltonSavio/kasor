import { glowClass, type PositionState } from "@/lib/position";
import { CardImage } from "./CardImage";
import { TickerRing } from "./TickerRing";

/** The Card's slab with a soft glow around it: green in profit, red at a loss, none for an owned or flat Card. */
export function GlowSlab({
  url,
  name,
  state,
  className = "",
  ring = false,
  hero = false,
}: {
  url?: string;
  name: string;
  state?: PositionState;
  className?: string;
  /** The ticker ring crowns the slab (the Card's own screen after a rip). */
  ring?: boolean;
  /** Its picture travels to the Card's own screen when the row is opened (a shared element of the page transition). */
  hero?: boolean;
}) {
  return (
    <div
      className={`glow-slab ${glowClass(state)} ${ring ? "has-ring" : ""} ${className}`.trim()}
      data-vt-hero={hero ? "" : undefined}
    >
      <CardImage url={url} name={name} />
      {ring ? <TickerRing /> : null}
    </div>
  );
}
