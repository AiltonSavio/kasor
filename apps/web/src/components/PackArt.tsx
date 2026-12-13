"use client";

import { type CSSProperties, useState } from "react";
import { packArtFor, packInkFor } from "@/lib/packArt";
import { PACK_H, PACK_W, packLettering, packSealTransform } from "@/lib/packFace";
import { formatPrice, type Pack } from "@/lib/packs";
import { SEAL_EDGE, SEAL_KNOCKOUT } from "@/lib/seal";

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
        <path
          fill={ink}
          fillRule="evenodd"
          d={icon ? SEAL_EDGE : (sealPath ?? SEAL_KNOCKOUT)}
          transform={`translate(${seal.x} ${seal.y}) scale(${seal.scale})`}
        />
        {icon && (
          <image
            key={icon}
            href={icon}
            width={52}
            height={52}
            x={6}
            y={6}
            transform={`translate(${seal.x} ${seal.y}) scale(${seal.scale})`}
            preserveAspectRatio="xMidYMid slice"
            style={{ clipPath: "circle(50% at center) fill-box" }}
            onError={() => setFailedSeal(icon)}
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
