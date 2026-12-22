import type { CSSProperties } from "react";
import "./lit.css";

/**
 * The light of a panel a token's logo stands on. The logo is asked for the way `MintLogo` and the Pack's seal ask for it:
 * a plain copy cached first would stop the seal from being painted.
 */
export function LogoLight({ image }: { image?: string }) {
  return (
    <span className="lit-light lit-logo" aria-hidden="true">
      {/* biome-ignore lint/performance/noImgElement: a token's picture from CoinGecko's hosts, not ours. */}
      {image && <img key={image} src={image} alt="" crossOrigin="anonymous" />}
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
