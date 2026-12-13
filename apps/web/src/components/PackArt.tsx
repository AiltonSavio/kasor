"use client";

import { type CSSProperties, useId, useState } from "react";
import { packArtFor, packInkFor } from "@/lib/packArt";
import { PACK_H, PACK_W, packLettering, packSealTransform } from "@/lib/packFace";
import { formatPrice, type Pack } from "@/lib/packs";
import { SEAL_KNOCKOUT } from "@/lib/seal";
import { MEDALLION } from "@/lib/tokenMedallion";

const TEETH = 22;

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

type Priority = "high" | "low";
export type PackArtwork = Pick<Pack, "code" | "name" | "price"> & { category: { label: string } };

export function PackArt({
  pack,
  src,
  accent,
  sealPath,
  sealImage,
  priority,
  sizes,
}: {
  pack: PackArtwork;
  src?: string;
  accent: string;
  sealPath?: string;
  sealImage?: string;
  priority?: Priority;
  sizes?: string;
}) {
  const [failed, setFailed] = useState(false);
  const category = pack.category.label;
  if (!failed) {
    return (
      <PackFace
        src={src ?? packArtFor({ name: pack.name, price: pack.price, category })}
        sealPath={sealPath}
        sealImage={sealImage}
        priority={priority}
        sizes={sizes}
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

export function PackFace({
  src,
  price,
  category,
  className,
  style,
  onError,
  sealPath,
  sealImage,
  priority,
  sizes,
}: {
  onError?: () => void;
  sealPath?: string;
  sealImage?: string;
  priority?: Priority;
  sizes?: string;
  src: string;
  price: number;
  category?: string;
  className?: string;
  style?: CSSProperties;
}) {
  const { ink, shadow } = packInkFor(price);
  const seal = packSealTransform();
  const [failedSeal, setFailedSeal] = useState<string>();
  const icon = sealImage !== failedSeal ? sealImage : undefined;
  return (
    <div
      className={className ? `pack-img pack-face ${className}` : "pack-img pack-face"}
      style={style}
      aria-hidden="true"
    >
      {/* biome-ignore lint/performance/noImgElement: static pack art, sized by its container */}
      <img
        src={src}
        srcSet={
          src.startsWith("/packs/")
            ? `${src.replace("/packs/", "/packs/small/")} 300w, ${src} 600w`
            : undefined
        }
        sizes={sizes ?? "(max-width: 600px) 58vw, 300px"}
        width={PACK_W}
        height={PACK_H}
        loading={priority === "low" ? "lazy" : "eager"}
        fetchPriority={priority}
        alt=""
        draggable={false}
        onError={onError}
      />
      <svg
        viewBox={`0 0 ${PACK_W} ${PACK_H}`}
        aria-hidden="true"
        style={{ filter: `drop-shadow(0 1px 1.5px ${shadow})` }}
      >
        {icon ? (
          <g transform={`translate(${seal.x} ${seal.y}) scale(${seal.scale})`}>
            <Medallion logo={icon} onError={() => setFailedSeal(icon)} />
          </g>
        ) : (
          <path
            fill={ink}
            fillRule="evenodd"
            d={sealPath ?? SEAL_KNOCKOUT}
            transform={`translate(${seal.x} ${seal.y}) scale(${seal.scale})`}
          />
        )}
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

/** A token's logo in full colour, cut round on a foil well, under the medallion's ring, in the seal's 64-unit box. */
function Medallion({ logo, onError }: { logo: string; onError: () => void }) {
  const id = useId();
  const { outerRadius: c, logoRadius: r, ringArt, well } = MEDALLION;
  return (
    <>
      <defs>
        <clipPath id={`${id}-cut`}>
          <circle cx={c} cy={c} r={r} />
        </clipPath>
        <radialGradient id={`${id}-well`} cx={well.x} cy={well.y} r={well.reach}>
          <stop offset="0" stopColor={well.light} />
          <stop offset="1" stopColor={well.shade} />
        </radialGradient>
      </defs>
      <circle cx={c} cy={c} r={r} fill={`url(#${id}-well)`} />
      <image
        key={logo}
        href={logo}
        x={c - r}
        y={c - r}
        width={2 * r}
        height={2 * r}
        preserveAspectRatio="xMidYMid slice"
        clipPath={`url(#${id}-cut)`}
        onError={onError}
      />
      <image href={ringArt} width={2 * c} height={2 * c} onError={onError} />
    </>
  );
}
