import type { CSSProperties } from "react";
import { TokenPicture } from "./TokenPicture";
import "./lit.css";

/** The light of a panel a token's logo stands on. */
export function LogoLight({ image }: { image?: string }) {
  return (
    <span className="lit-light lit-logo" aria-hidden="true">
      <TokenPicture image={image} />
    </span>
  );
}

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
