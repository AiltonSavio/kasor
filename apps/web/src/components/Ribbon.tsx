import { RIBBON_PATH } from "@/lib/ribbonPath";
import { tickerText } from "@/lib/ticker";

/** One amber band that curls in behind the top of the slab and runs off the right edge, carrying the prices as text. */
/** One ribbon per page, so a fixed id is safe and server and client markup always agree. */
const ID = "ticker-path";
const PATH = RIBBON_PATH;

export function Ribbon({ className }: { className?: string }) {
  return (
    <svg className={`ribbon ${className ?? ""}`} viewBox="0 0 400 140" aria-hidden="true" focusable="false">
      <path d={PATH} className="ribbon-band" />
      <path id={ID} d={PATH} fill="none" />
      <text className="ribbon-text" dominantBaseline="central">
        <textPath href={`#${ID}`} startOffset="30">
          {tickerText()}
        </textPath>
      </text>
    </svg>
  );
}
