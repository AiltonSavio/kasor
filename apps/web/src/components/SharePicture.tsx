import type { ReactNode } from "react";
import { PRODUCT_NAME } from "@/lib/brand";
import { DEFAULT_LAYOUT, type Layout, PICTURE } from "@/lib/sharePicture";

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

/** Where the empty disc sits on a Pack's art, as fractions of its width and height (`lib/pouchFace.ts`'s TOKEN_DISC). */
const DISC = { x: 0.5, y: 0.497, r: 131 / 600 } as const;
/** A Pack's art is 3 wide to 5 tall. */
const PACK_RATIO = 0.6;
/** The most characters of a name the picture draws: a longer one is cut, so it never runs off the picture. */
const NAME_MAX = 22;

const cut = (text: string, max: number) =>
  text.length > max ? `${text.slice(0, max - 1).trimEnd()}…` : text;
/** A name set smaller the longer it is, so it stays on one line. */
const nameSize = (name: string, at: number) => (name.length > 13 ? Math.round(at * 0.74) : at);

type Box = { display: "flex" } & Record<string, unknown>;
const flex = (style: Record<string, unknown>): Box => ({ display: "flex", ...style });

/** The token's logo as a round seal; where it could not be loaded, its first letter on the same disc. */
function Seal({ logo, letter, size }: { logo?: string; letter: string; size: number }) {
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

/** Kasor's own seal, for a token with no name and no logo. */
function KasorSeal({ size }: { size: number }) {
  return (
    <div
      style={flex({
        width: size,
        height: size,
        borderRadius: size / 2,
        background: BRASS_PALE,
        color: GROUND,
        alignItems: "center",
        justifyContent: "center",
        fontSize: Math.round(size * 0.55),
        boxShadow: "0 18px 40px rgba(0,0,0,0.55)",
      })}
    >
      K
    </div>
  );
}

/** The Pack: its art with a seal on its empty disc, or a plain brass panel when its art could not be loaded. */
function PackArt({
  pack,
  height,
  seal,
  style,
}: {
  pack: NonNullable<PictureFacts["pack"]>;
  height: number;
  /** Drawn centred on the Pack's disc, `scale` times its width (1 fills the disc); none leaves the disc empty. */
  seal?: { scale?: number; paint: (size: number) => ReactNode };
  style?: Record<string, unknown>;
}) {
  const width = Math.round(height * PACK_RATIO);
  const size = seal ? Math.round(2 * DISC.r * width * (seal.scale ?? 1)) : 0;
  return (
    <div style={flex({ position: "relative", width, height, ...style })}>
      {pack.art ? (
        // biome-ignore lint/performance/noImgElement: drawn by next/og, which has no Image component
        <img src={pack.art} width={width} height={height} alt="" />
      ) : (
        <div
          style={flex({
            width,
            height,
            borderRadius: 18,
            background: `linear-gradient(160deg, ${BRASS_PALE}, ${BRASS})`,
          })}
        />
      )}
      {seal && (
        <div
          style={flex({
            position: "absolute",
            left: Math.round(DISC.x * width - size / 2),
            top: Math.round(DISC.y * height - size / 2),
          })}
        >
          {seal.paint(size)}
        </div>
      )}
    </div>
  );
}

const packLine = (pack: NonNullable<PictureFacts["pack"]>) => `${pack.name} · $${pack.price}`;

function Frame({ children }: { children: ReactNode }) {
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
      {children}
    </div>
  );
}

function Name({ text, size, align = "flex-start" }: { text: string; size: number; align?: string }) {
  return (
    <div style={flex({ fontSize: nameSize(text, size), lineHeight: 1.05, color: IVORY, alignSelf: align })}>
      {text}
    </div>
  );
}

function Line({ text, size, align = "flex-start" }: { text: string; size: number; align?: string }) {
  return <div style={flex({ fontSize: size, color: BRASS_PALE, alignSelf: align })}>{text}</div>;
}

/** Pack art large on the left; the token's logo and name, and the Pack and its price, on the right. */
function Hero({ name, logo, pack }: Required<Pick<PictureFacts, "name">> & PictureFacts) {
  const letter = name.charAt(0).toUpperCase();
  return (
    <Frame>
      {pack && (
        <PackArt
          pack={pack}
          height={500}
          style={{ position: "absolute", left: 96, top: 65 }}
          seal={{ paint: (size) => <Seal logo={logo} letter={letter} size={size} /> }}
        />
      )}
      <div
        style={flex({
          position: "absolute",
          left: pack ? 500 : 90,
          right: 70,
          top: 0,
          bottom: 0,
          flexDirection: "column",
          justifyContent: "center",
          gap: 28,
        })}
      >
        <Seal logo={logo} letter={letter} size={150} />
        <Name text={cut(name, NAME_MAX)} size={104} />
        {pack && <Line text={packLine(pack)} size={50} />}
      </div>
    </Frame>
  );
}

/** The Pack centred, the token's logo over it as a round seal, the name beneath. */
function SealLayout({ name, logo, pack }: Required<Pick<PictureFacts, "name">> & PictureFacts) {
  const letter = name.charAt(0).toUpperCase();
  return (
    <Frame>
      <div
        style={flex({
          position: "absolute",
          left: 0,
          right: 0,
          top: 0,
          bottom: 0,
          flexDirection: "column",
          alignItems: "center",
          justifyContent: "center",
          gap: 14,
        })}
      >
        {pack && (
          <PackArt
            pack={pack}
            height={390}
            seal={{ scale: 1.85, paint: (size) => <Seal logo={logo} letter={letter} size={size} /> }}
          />
        )}
        {!pack && <Seal logo={logo} letter={letter} size={260} />}
        <Name text={cut(name, NAME_MAX)} size={84} align="center" />
        {pack && <Line text={packLine(pack)} size={40} align="center" />}
      </div>
    </Frame>
  );
}

/** The token's logo very large on the left, the Pack leaning beside it. */
function LogoLayout({ name, logo, pack }: Required<Pick<PictureFacts, "name">> & PictureFacts) {
  const letter = name.charAt(0).toUpperCase();
  return (
    <Frame>
      <div
        style={flex({
          position: "absolute",
          left: 80,
          top: 0,
          bottom: 0,
          width: 520,
          flexDirection: "column",
          alignItems: "center",
          justifyContent: "center",
          gap: 22,
        })}
      >
        <Seal logo={logo} letter={letter} size={360} />
        <Name text={cut(name, 16)} size={78} align="center" />
        {pack && <Line text={packLine(pack)} size={38} align="center" />}
      </div>
      {pack && (
        <PackArt
          pack={pack}
          height={500}
          style={{ position: "absolute", left: 700, top: 65, transform: "rotate(8deg)" }}
          seal={{ paint: (size) => <Seal logo={logo} letter={letter} size={size} /> }}
        />
      )}
    </Frame>
  );
}

/** Kasor's own picture: for a token with no name and no logo, and for one that could not be read. */
function Fallback({ pack }: Pick<PictureFacts, "pack">) {
  return (
    <Frame>
      {pack && (
        <PackArt
          pack={pack}
          height={500}
          style={{ position: "absolute", left: 96, top: 65 }}
          seal={{ paint: (size) => <KasorSeal size={size} /> }}
        />
      )}
      <div
        style={flex({
          position: "absolute",
          left: pack ? 500 : 0,
          right: pack ? 70 : 0,
          top: 0,
          bottom: 0,
          flexDirection: "column",
          justifyContent: "center",
          alignItems: pack ? "flex-start" : "center",
          gap: 28,
        })}
      >
        <KasorSeal size={150} />
        <Name text={PRODUCT_NAME} size={120} align={pack ? "flex-start" : "center"} />
        {pack && <Line text={packLine(pack)} size={50} />}
      </div>
    </Frame>
  );
}

/**
 * The picture a shared token link shows (1200 by 630), drawn by `next/og`: every box with children is a flex box, and
 * every number is for a 320 by 168 view of it, where a chat app shows it smallest.
 */
export function SharePicture({
  facts,
  layout = DEFAULT_LAYOUT,
}: {
  facts: PictureFacts;
  layout?: Layout | "fallback";
}) {
  const { name, logo, pack } = facts;
  if (layout === "fallback" || (!name && !logo)) return <Fallback pack={pack} />;
  const named = { ...facts, name: name ?? "" };
  if (layout === "seal") return <SealLayout {...named} />;
  if (layout === "logo") return <LogoLayout {...named} />;
  return <Hero {...named} />;
}
