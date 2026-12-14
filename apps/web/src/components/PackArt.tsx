"use client";

import { type CSSProperties, useId, useState } from "react";
import { categoryIcon, ICON_VIEW } from "@/lib/categoryIcon";
import { packArtFor, packInkFor } from "@/lib/packArt";
import { PACK_H, PACK_W, type PackLine, packLettering, packSealTransform } from "@/lib/packFace";
import { formatPrice, type Pack } from "@/lib/packs";
import { SEAL_KNOCKOUT } from "@/lib/seal";
import { TOKEN_DISC, TOKEN_RIM, type TokenFace, tokenFace } from "@/lib/tokenFace";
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
  src,
  accent,
  sealPath,
  sealImage,
  sealName,
  priority,
  sizes,
}: {
  pack: PackArtwork;
  src?: string;
  accent: string;
  sealPath?: string;
  sealImage?: string;
  sealName?: string;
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
        sealName={sealName}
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

/**
 * A Pack's face. With a token's logo it is the token's Pack (`tokenFace`); with none, or when the logo or its Pouch
 * cannot load, it is the plain Pack: the art given, the seal, the franchise and the price.
 */
export function PackFace({
  src,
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
}: {
  onError?: () => void;
  sealPath?: string;
  sealImage?: string;
  sealName?: string;
  priority?: Priority;
  sizes?: string;
  src: string;
  price: number;
  category?: string;
  className?: string;
  style?: CSSProperties;
}) {
  const plain = packInkFor(price);
  const seal = packSealTransform();
  const [failedSeal, setFailedSeal] = useState<string>();
  const logo = sealImage !== failedSeal ? sealImage : undefined;
  const token = logo ? tokenFace({ price, category, name: sealName }) : undefined;
  const art = token?.art ?? src;
  const { ink, shadow } = token ?? plain;
  return (
    <div
      className={className ? `pack-img pack-face ${className}` : "pack-img pack-face"}
      style={style}
      aria-hidden="true"
      data-face={token ? "token" : "plain"}
    >
      {/* biome-ignore lint/performance/noImgElement: static pack art, sized by its container */}
      <img
        src={art}
        srcSet={
          art.startsWith("/packs/")
            ? `${art.replace("/packs/", "/packs/small/")} 300w, ${art} 600w`
            : undefined
        }
        sizes={sizes ?? "(max-width: 600px) 58vw, 300px"}
        width={PACK_W}
        height={PACK_H}
        loading={priority === "low" ? "lazy" : "eager"}
        fetchPriority={priority}
        alt=""
        draggable={false}
        onError={token ? () => setFailedSeal(logo) : onError}
      />
      <svg
        viewBox={`0 0 ${PACK_W} ${PACK_H}`}
        aria-hidden="true"
        style={{ filter: `drop-shadow(0 1px 1.5px ${shadow})` }}
      >
        {token && logo ? (
          <TokenMarks face={token} logo={logo} onError={() => setFailedSeal(logo)} />
        ) : (
          <>
            <path
              fill={ink}
              fillRule="evenodd"
              d={sealPath ?? SEAL_KNOCKOUT}
              transform={`translate(${seal.x} ${seal.y}) scale(${seal.scale})`}
            />
            {packLettering(price, category).map((line) => (
              <FaceLine key={line.text} line={line} ink={ink} />
            ))}
          </>
        )}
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
      className={line.font === "serif" ? "pack-face-serif" : "pack-face-sans"}
      style={{ fontSize: line.size, fontWeight: line.weight, letterSpacing: line.tracking }}
    >
      {line.text}
    </text>
  );
}

/** The token's logo cut round in the Pouch's disc, its name, the Pack type's plate and the price. */
function TokenMarks({ face, logo, onError }: { face: TokenFace; logo: string; onError: () => void }) {
  const id = useId();
  const { cx, cy, r } = TOKEN_DISC;
  const { plate } = face;
  const scale = plate.icon.size / ICON_VIEW;
  return (
    <>
      <defs>
        <clipPath id={`${id}-cut`}>
          <circle cx={cx} cy={cy} r={r} />
        </clipPath>
      </defs>
      <image
        key={logo}
        href={logo}
        x={cx - r}
        y={cy - r}
        width={2 * r}
        height={2 * r}
        preserveAspectRatio="xMidYMid slice"
        clipPath={`url(#${id}-cut)`}
        onError={onError}
      />
      <circle cx={cx} cy={cy} r={r} fill="none" stroke={TOKEN_RIM.colour} strokeWidth={TOKEN_RIM.width} />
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
