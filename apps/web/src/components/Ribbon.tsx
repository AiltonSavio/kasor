import { useId } from "react";
import { tickerText } from "@/lib/ticker";

/** One amber band that curls in behind the top of the slab and runs off the right edge, carrying the prices as text. */
const PATH = "M16 112C6 62 60 34 140 26C240 17 330 28 430 52";

export function Ribbon({ className }: { className?: string }) {
  const id = useId();
  return (
    <svg className={`ribbon ${className ?? ""}`} viewBox="0 0 400 130" aria-hidden="true" focusable="false">
      <path d={PATH} className="ribbon-band" />
      <path id={id} d={PATH} fill="none" />
      <text className="ribbon-text" dominantBaseline="central">
        <textPath href={`#${id}`} startOffset="22">
          {tickerText()}
        </textPath>
      </text>
    </svg>
  );
}
