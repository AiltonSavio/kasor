import { useId } from "react";
import { tickerText } from "@/lib/ticker";

/** One amber band that curls in behind the top of the slab and runs off the right edge, carrying the prices as text. */
const PATH = "M44 124C-6 104 8 44 124 30C236 17 340 26 470 54";

export function Ribbon({ className }: { className?: string }) {
  const id = useId();
  return (
    <svg className={`ribbon ${className ?? ""}`} viewBox="0 0 400 140" aria-hidden="true" focusable="false">
      <path d={PATH} className="ribbon-band" />
      <path id={id} d={PATH} fill="none" />
      <text className="ribbon-text" dominantBaseline="central">
        <textPath href={`#${id}`} startOffset="30">
          {tickerText()}
        </textPath>
      </text>
    </svg>
  );
}
