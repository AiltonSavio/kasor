"use client";

import { type CSSProperties, useId, useState } from "react";
import { categoryIcon, ICON_VIEW } from "@/lib/categoryIcon";
import { formatPrice, type Pack } from "@/lib/packs";
import {
  DISC_SEAL,
  type FaceOptions,
  KASOR_SEAL,
  PACK_H,
  PACK_W,
  type PackLine,
  type PackMark,
  type PouchFace,
  pouchArtUrl,
  pouchFace,
  TOKEN_DISC,
  TOKEN_RIM,
} from "@/lib/pouchFace";
import { IconPaths } from "./CategoryGlyph";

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
  accent,
  sealPath,
  sealImage,
  sealName,
  priority,
  sizes,
}: PackMark & {
  pack: PackArtwork;
  accent: string;
  priority?: Priority;
  sizes?: string;
}) {
  const category = pack.category.label;
  const art = pouchArtUrl(pack.price, category);
  const [failedArt, setFailedArt] = useState<string>();
  if (failedArt !== art) {
    return (
      <PackFace
        sealPath={sealPath}
        sealImage={sealImage}
        sealName={sealName}
        priority={priority}
        sizes={sizes}
        price={pack.price}
        category={category}
        onError={() => setFailedArt(art)}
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
  price,
  category,
  className,
  style,
  onError,
  sealPath,
  sealImage,
  sealName,
  priority,
  sizes,
}: FaceOptions & {
  onError?: () => void;
  priority?: Priority;
  sizes?: string;
  className?: string;
  style?: CSSProperties;
}) {
  const [failedSeal, setFailedSeal] = useState<string>();
  const face = pouchFace(
    { price, category, sealImage, sealPath, sealName },
    failedSeal && failedSeal === sealImage ? "failed" : "ready",
  );
  const { art, shadow } = face;
  return (
    <div
      className={className ? `pack-img pack-face ${className}` : "pack-img pack-face"}
      style={style}
      aria-hidden="true"
    >
      {/* biome-ignore lint/performance/noImgElement: static pack art, sized by its container */}
      <img
        src={art}
        srcSet={`${art.replace("/packs/", "/packs/small/")} 300w, ${art} 600w`}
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
        <PackMarks face={face} onError={() => setFailedSeal(sealImage)} />
      </svg>
    </div>
  );
}

function FaceLine({ line, ink }: { line: PackLine; ink: string }) {
  return (
    <text
      x={PACK_W / 2}
      y={line.y}
      textAnchor="middle"
      fill={ink}
      fillOpacity={line.opacity}
      className="pack-face-sans"
      style={{ fontSize: line.size, fontWeight: line.weight, letterSpacing: line.tracking }}
    >
      {line.text}
    </text>
  );
}

/** The Pouch's marks in the Pack's box, for an svg laid over its art. */
export function PackMarks({ face, onError }: { face: PouchFace; onError?: () => void }) {
  const id = useId();
  const { cx, cy, r } = TOKEN_DISC;
  const { plate, mark } = face;
  const scale = plate.icon.size / ICON_VIEW;
  return (
    <>
      {mark.kind === "logo" ? (
        <>
          <defs>
            <clipPath id={`${id}-cut`}>
              <circle cx={cx} cy={cy} r={r} />
            </clipPath>
          </defs>
          <image
            key={mark.src}
            href={mark.src}
            x={cx - r}
            y={cy - r}
            width={2 * r}
            height={2 * r}
            preserveAspectRatio="xMidYMid slice"
            clipPath={`url(#${id}-cut)`}
            onError={onError}
          />
        </>
      ) : (
        mark.kind === "seal" && (
          <>
            <circle cx={cx} cy={cy} r={r} fill={DISC_SEAL.ink} />
            <path
              fill={DISC_SEAL.brass}
              fillRule="evenodd"
              d={mark.path}
              transform={`translate(${DISC_SEAL.x} ${DISC_SEAL.y}) scale(${DISC_SEAL.scale})`}
            />
          </>
        )
      )}
      {mark.kind === "kasor" && (
        <g transform={`translate(${KASOR_SEAL.x} ${KASOR_SEAL.y}) scale(${KASOR_SEAL.scale})`}>
          <path
            d={KASOR_SEAL.edge}
            fill={KASOR_SEAL.brass}
            stroke={TOKEN_RIM.colour}
            strokeWidth={KASOR_SEAL.rim}
            strokeLinejoin="round"
          />
          <path d={KASOR_SEAL.k} fill={KASOR_SEAL.ink} />
        </g>
      )}
      {(mark.kind === "logo" || mark.kind === "seal") && (
        <circle cx={cx} cy={cy} r={r} fill="none" stroke={TOKEN_RIM.colour} strokeWidth={TOKEN_RIM.width} />
      )}
      {face.name && <FaceLine line={face.name} ink={face.ink} />}
      <rect
        x={plate.cx - plate.w / 2}
        y={plate.cy - plate.h / 2}
        width={plate.w}
        height={plate.h}
        rx={plate.radius}
        fill={plate.fill}
        transform={`translate(${plate.cx} ${plate.cy}) skewX(${plate.skew}) translate(${-plate.cx} ${-plate.cy})`}
      />
      <g transform={`translate(${plate.icon.x} ${plate.icon.y}) scale(${scale})`} color={plate.ink}>
        <IconPaths shapes={categoryIcon(plate.icon.id)} />
      </g>
      <text
        x={plate.textX}
        y={plate.cy}
        dominantBaseline="central"
        textLength={plate.textW}
        lengthAdjust="spacing"
        fill={plate.ink}
        className="pack-face-sans"
        style={{ fontSize: plate.size, fontWeight: plate.weight }}
      >
        {plate.text}
      </text>
      <FaceLine line={face.price} ink={face.ink} />
    </>
  );
}
