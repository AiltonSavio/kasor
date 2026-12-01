"use client";

import { type CSSProperties, useState } from "react";
import { packArtFor, packInkFor } from "@/lib/packArt";
import { PACK_H, PACK_W, packLettering, packSealTransform } from "@/lib/packFace";
import { formatPrice, type Pack } from "@/lib/packs";
import { SEAL_KNOCKOUT } from "@/lib/seal";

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
 * A pack: its pouch art (every price wears one, `packArtFor`) with its own lettering. The CSS foil, tinted by the pack's accent,
 * stands in only when the image cannot be loaded.
 */
export function PackArt({ pack, accent }: { pack: Pack; accent: string }) {
  const [failed, setFailed] = useState(false);
  const category = pack.category.label;
  if (!failed) {
    return (
      <PackFace
        src={packArtFor({ name: pack.name, price: pack.price, category })}
        price={pack.price}
        category={category}
        onError={() => setFailed(true)}
      />
    );
  }
  const style = { "--accent": accent, clipPath: CRIMP } as CSSProperties;
  return (
    <div className="pack" style={style} aria-hidden="true">
      <span className="pack-foil" />
      <span className="pack-sheen" />
      <span className="pack-category">{category}</span>
      <span className="pack-price">{formatPrice(pack.price)}</span>
      <span className="pack-label">Pack</span>
    </div>
  );
}

/**
 * A pack's art with its lettering set over it: the Kasor seal and the franchise name in the calm top area, the price
 * in the calm lower band. The lettering is an SVG in the art's own units, so it scales exactly with the image.
 */
export function PackFace({
  src,
  price,
  category,
  className,
  style,
  onError,
}: {
  /** The image could not be loaded. */
  onError?: () => void;
  src: string;
  price: number;
  category?: string;
  className?: string;
  style?: CSSProperties;
}) {
  const { ink, shadow } = packInkFor(price);
  const seal = packSealTransform();
  return (
    <div
      className={className ? `pack-img pack-face ${className}` : "pack-img pack-face"}
      style={style}
      aria-hidden="true"
    >
      {/* biome-ignore lint/performance/noImgElement: static pack art, sized by its container */}
      <img src={src} alt="" draggable={false} onError={onError} />
      <svg
        viewBox={`0 0 ${PACK_W} ${PACK_H}`}
        aria-hidden="true"
        style={{ filter: `drop-shadow(0 1px 1.5px ${shadow})` }}
      >
        <path
          fill={ink}
          fillRule="evenodd"
          d={SEAL_KNOCKOUT}
          transform={`translate(${seal.x} ${seal.y}) scale(${seal.scale})`}
        />
        {packLettering(price, category).map((line) => (
          <text
            key={line.text}
            x={PACK_W / 2}
            y={line.y}
            textAnchor="middle"
            fill={ink}
            fillOpacity={line.opacity}
            className={line.font === "serif" ? "pack-face-serif" : "pack-face-sans"}
            style={{ fontSize: line.size, fontWeight: line.weight, letterSpacing: line.tracking }}
          >
            {line.text}
          </text>
        ))}
      </svg>
    </div>
  );
}
