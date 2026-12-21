import type { CSSProperties } from "react";
import "./lit.css";

/** The light of a `.lit` panel: the picture of what stands on it, blurred. A panel with no picture is plain dark glass. */
export function LitLight({ art }: { art?: string }) {
  return (
    <span
      className="lit-light"
      aria-hidden="true"
      style={art ? ({ "--lit-art": `url(${JSON.stringify(art)})` } as CSSProperties) : undefined}
    />
  );
}
