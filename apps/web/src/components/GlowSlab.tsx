import { glowClass, type PositionState } from "@/lib/position";
import { CardImage } from "./CardImage";

/** The Card's slab with a soft glow around it: green in profit, red at a loss, none for an owned or flat Card. */
export function GlowSlab({
  url,
  name,
  state,
  className = "",
}: {
  url?: string;
  name: string;
  state?: PositionState;
  className?: string;
}) {
  return (
    <div className={`glow-slab ${glowClass(state)} ${className}`.trim()}>
      <CardImage url={url} name={name} />
    </div>
  );
}
