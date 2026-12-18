import type { ReactNode } from "react";
import { PRODUCT_NAME } from "@/lib/brand";
import { DISC, PACK_H, PACK_W } from "@/lib/pouchArt";
import { SEAL_COLOURS, SEAL_EDGE, SEAL_K } from "@/lib/seal";
import { PICTURE } from "@/lib/sharePicture";

/** What the picture draws. The caller reads it (`server/tokenPack/previewFacts`) and loads the images; this only draws. */
export type PictureFacts = {
  /** What the token is called; none when it has no name. */
  name?: string;
  /** The token's logo as an address the renderer can read; none when it has none or could not be loaded. */
  logo?: string;
  pack?: { name: string; price: number; art?: string };
};

const GROUND = "#07090c";
const ICE = "#e8f1fa";
const IVORY = "#f4efe4";
const BRASS = "#c9a55c";
const BRASS_PALE = "#e6c98a";

/** The most characters of a name the picture draws: a longer one is cut, so it never runs off the picture. */
const NAME_MAX = 24;
/** The widest the words under the mark may be, and the mark's size. */
const COLUMN = 560;
const MARK = 360;
/** The Pouch's height, leaving its tilt room inside the picture. */
const POUCH = 560;
const TILT = 8;
/** What a character of the picture's font takes of its size, on average: sets how large a line may be before it is too wide. */
const CHAR_EM = 0.55;

const cut = (text: string, max: number) =>
  text.length > max ? `${text.slice(0, max - 1).trimEnd()}…` : text;
/** The largest size, from `least` to `base`, at which `text` fits `width` on one line. */
const fitSize = (text: string, width: number, base: number, least: number) =>
  Math.max(least, Math.min(base, Math.floor(width / (text.length * CHAR_EM))));

type Box = { display: "flex" } & Record<string, unknown>;
const flex = (style: Record<string, unknown>): Box => ({ display: "flex", ...style });

/** The token's logo as a round seal; where it could not be loaded, its first letter on the same disc. */
function TokenMark({ logo, letter, size }: { logo?: string; letter: string; size: number }) {
  return (
    <div
      style={flex({
        width: size,
        height: size,
        borderRadius: size / 2,
        overflow: "hidden",
        border: `${Math.max(4, Math.round(size / 28))}px solid ${BRASS_PALE}`,
        background: BRASS_PALE,
        alignItems: "center",
        justifyContent: "center",
        color: GROUND,
        fontSize: Math.round(size * 0.5),
        boxShadow: "0 18px 40px rgba(0,0,0,0.55)",
      })}
    >
      {logo ? (
        // biome-ignore lint/performance/noImgElement: drawn by next/og, which has no Image component
        <img src={logo} width={size} height={size} alt="" style={{ objectFit: "cover" }} />
      ) : (
        letter
      )}
    </div>
  );
}

/** Kasor's own seal (`lib/seal.ts`), for a token with no name and no logo. */
function KasorMark({ size }: { size: number }) {
  return (
    <div
      style={flex({
        width: size,
        height: size,
        boxShadow: "0 18px 40px rgba(0,0,0,0.55)",
        borderRadius: size / 2,
      })}
    >
      <svg width={size} height={size} viewBox="0 0 64 64" aria-hidden="true">
        <path d={SEAL_EDGE} fill={SEAL_COLOURS.brass} />
        <path d={SEAL_K} fill={SEAL_COLOURS.ink} />
      </svg>
    </div>
  );
}

/** The Pack, tilted: its art with the mark on its empty disc, or a plain brass panel when its art could not be loaded. */
function Pouch({
  pack,
  mark,
}: {
  pack: NonNullable<PictureFacts["pack"]>;
  mark: (size: number) => ReactNode;
}) {
  const width = Math.round((POUCH * PACK_W) / PACK_H);
  const size = Math.round(2 * DISC.r * width);
  return (
    <div
      style={flex({
        position: "absolute",
        right: 110,
        top: (PICTURE.height - POUCH) / 2,
        width,
        height: POUCH,
        transform: `rotate(${TILT}deg)`,
      })}
    >
      {pack.art ? (
        // biome-ignore lint/performance/noImgElement: drawn by next/og, which has no Image component
        <img src={pack.art} width={width} height={POUCH} alt="" />
      ) : (
        <div
          style={flex({
            width,
            height: POUCH,
            borderRadius: 18,
            background: `linear-gradient(160deg, ${BRASS_PALE}, ${BRASS})`,
          })}
        />
      )}
      <div
        style={flex({
          position: "absolute",
          left: Math.round(DISC.x * width - size / 2),
          top: Math.round(DISC.y * POUCH - size / 2),
        })}
      >
        {mark(size)}
      </div>
    </div>
  );
}

/** "<Pack> · $<price>" on one line that is never broken between name and price: set smaller when long, and on two planned lines when that is too small. */
function PackLine({ pack }: { pack: NonNullable<PictureFacts["pack"]> }) {
  const price = `$${pack.price}`;
  const whole = `${pack.name} · ${price}`;
  const size = fitSize(whole, COLUMN, 40, 0);
  const text = { color: BRASS_PALE, whiteSpace: "nowrap" } as const;
  if (size >= 30) return <div style={flex({ ...text, fontSize: size })}>{whole}</div>;
  return (
    <div style={flex({ flexDirection: "column", alignItems: "center", gap: 4 })}>
      <div style={flex({ ...text, fontSize: fitSize(pack.name, COLUMN, 34, 26) })}>{pack.name}</div>
      <div style={flex({ ...text, fontSize: 34 })}>{price}</div>
    </div>
  );
}

/**
 * The token's mark very large on the left with its name under it and the Pack and its price under that, the Pack's
 * Pouch tilted on the right. `mark` is the token's seal, or Kasor's.
 */
function Composition({
  name,
  mark,
  pack,
}: {
  name: string;
  mark: (size: number) => ReactNode;
  pack?: PictureFacts["pack"];
}) {
  const shown = cut(name, NAME_MAX);
  return (
    <div
      style={flex({
        position: "relative",
        width: PICTURE.width,
        height: PICTURE.height,
        background: `radial-gradient(760px 480px at 72% 50%, #17202b 0%, ${GROUND} 74%)`,
        color: ICE,
        overflow: "hidden",
      })}
    >
      <div
        style={flex({
          position: "absolute",
          left: pack ? 60 : 0,
          width: pack ? 640 : PICTURE.width,
          top: 0,
          bottom: 0,
          flexDirection: "column",
          alignItems: "center",
          justifyContent: "center",
          gap: 22,
        })}
      >
        {mark(MARK)}
        <div
          style={flex({
            fontSize: fitSize(shown, COLUMN, 84, 40),
            lineHeight: 1.05,
            color: IVORY,
            whiteSpace: "nowrap",
          })}
        >
          {shown}
        </div>
        {pack && <PackLine pack={pack} />}
      </div>
      {pack && <Pouch pack={pack} mark={mark} />}
    </div>
  );
}

/**
 * The picture a shared token link shows (1200 by 630), drawn by `next/og`: every box with children is a flex box, and
 * every number is for a 320 by 168 view of it, where a chat app shows it smallest. A token with no name and no logo,
 * or one that could not be read, gets the same picture with Kasor's mark in the logo's place and no address.
 */
export function SharePicture({ facts, fallback }: { facts: PictureFacts; fallback?: boolean }) {
  const { name, logo, pack } = facts;
  if (fallback || (!name && !logo))
    return <Composition name={PRODUCT_NAME} mark={(size) => <KasorMark size={size} />} pack={pack} />;
  const shown = name ?? "";
  const letter = shown.charAt(0).toUpperCase();
  return (
    <Composition
      name={shown}
      mark={(size) => <TokenMark logo={logo} letter={letter} size={size} />}
      pack={pack}
    />
  );
}
