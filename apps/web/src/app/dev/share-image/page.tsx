"use client";

import { notFound } from "next/navigation";
import { PackFace } from "@/components/PackArt";
import { PRODUCT_LINE, PRODUCT_NAME } from "@/lib/brand";
import { SHARE_IMAGE } from "@/lib/sharePreview";
import { tokenSeal } from "@/lib/tokenMedallion";

/** The picture a shared Kasor link shows, drawn from real Pack faces; public/brand/kasor-share.jpg is a screenshot of this page at 1200x630. */
const SEAL = tokenSeal(
  { image: "/dev/token-logos/wif.png" },
  { logo: "/dev/token-logos/wif.png", title: PRODUCT_NAME },
);
const PACKS = [
  { price: 25, category: "Pokémon", left: 566, top: 160, width: 186 },
  { price: 5000, category: "One Piece", left: 764, top: 133, width: 218 },
  { price: 100, category: "Basketball", left: 994, top: 160, width: 186 },
] as const;

export default function ShareImageDev() {
  if (process.env.NODE_ENV === "production") notFound();
  return (
    <main
      data-share-image
      style={{
        position: "relative",
        width: SHARE_IMAGE.width,
        height: SHARE_IMAGE.height,
        overflow: "hidden",
        background: "radial-gradient(760px 480px at 76% 52%, #17202b 0%, #07090c 72%)",
        color: "var(--ice)",
      }}
    >
      <div
        style={{
          position: "absolute",
          left: 70,
          top: 0,
          bottom: 0,
          width: 470,
          display: "flex",
          flexDirection: "column",
          justifyContent: "center",
          gap: 26,
        }}
      >
        <div style={{ display: "flex", alignItems: "center", gap: 20 }}>
          {/* biome-ignore lint/performance/noImgElement: a fixed brand mark in a screenshot page */}
          <img src="/brand/kasor-seal.svg" width={76} height={76} alt="" />
          <span
            style={{ fontFamily: "var(--font-display)", fontSize: 88, lineHeight: 1, color: "var(--ivory)" }}
          >
            {PRODUCT_NAME}
          </span>
        </div>
        <p
          style={{
            margin: 0,
            fontFamily: "var(--font-display)",
            fontSize: 48,
            lineHeight: 1.06,
            color: "var(--ivory)",
          }}
        >
          {PRODUCT_LINE}
        </p>
        <p style={{ margin: 0, fontSize: 24, lineHeight: 1.35, color: "var(--muted)", maxWidth: 440 }}>
          Find a Solana token and see which Packs you could open for it.
        </p>
        <p style={{ margin: 0, fontSize: 21, letterSpacing: "0.1em", color: "var(--brass)" }}>KASOR.APP</p>
      </div>
      {PACKS.map(({ price, category, left, top, width }) => (
        <PackFace
          key={price}
          price={price}
          category={category}
          priority="high"
          sizes={`${width * 2}px`}
          style={{
            position: "absolute",
            left,
            top,
            width,
            filter: "drop-shadow(0 26px 34px rgb(0 0 0 / 0.65))",
          }}
          {...SEAL}
        />
      ))}
    </main>
  );
}
