import type { CSSProperties } from "react";
import { packArtFor } from "@/lib/packArt";
import type { Pack } from "@/lib/packs";

const TEETH = 22;

/** The crimped foil edge of a pack: a zigzag along the top and the bottom. */
const CRIMP = (() => {
  const w = 100 / TEETH;
  const top: string[] = [];
  const bottom: string[] = [];
  for (let i = 0; i <= TEETH; i++) {
    top.push(`${(i * w).toFixed(2)}% ${i % 2 === 0 ? "0%" : "2.2%"}`);
    bottom.unshift(`${(i * w).toFixed(2)}% ${i % 2 === 0 ? "100%" : "97.8%"}`);
  }
  return `polygon(${[...top, ...bottom].join(",")})`;
})();

/**
 * Our own pack art, drawn in CSS and tinted by the pack's accent: foil, a crimped edge, a sheen, the category and the
 * price. One look per price point; a PNG per price replaces the drawing once the art exists in `public/packs/`.
 */
export function PackArt({ pack, accent }: { pack: Pack; accent: string }) {
  const art = packArtFor(pack.price);
  const style = { "--accent": accent, clipPath: art ? undefined : CRIMP } as CSSProperties;
  if (art) {
    // biome-ignore lint/performance/noImgElement: static pack art, sized by its container
    return <img className="pack-img" src={art} alt="" draggable={false} />;
  }
  const category = pack.name.replace(/ Pack$/, "");
  return (
    <div className="pack" style={style} aria-hidden="true">
      <span className="pack-foil" />
      <span className="pack-sheen" />
      <span className="pack-category">{category}</span>
      <span className="pack-price">${pack.price}</span>
      <span className="pack-label">Pack</span>
    </div>
  );
}
