"use client";

import { notFound } from "next/navigation";
import { PackFace } from "@/components/PackArt";
import { tokenSeal } from "@/lib/tokenMedallion";

/** A token's mark with a square, a round and a transparent logo on a pale, a gold and a dark Pack. */
const TOKEN_LOGOS = ["square", "round", "transparent"] as const;
const PRICES = [5000, 50, 2500] as const;

function Row({ logo }: { logo: (typeof TOKEN_LOGOS)[number] }) {
  const src = `/dev/token-logos/${logo}.png`;
  const seal = tokenSeal({ image: src, symbol: logo });
  return (
    <section
      data-logo={logo}
      style={{
        display: "grid",
        gridTemplateColumns: "36px repeat(3, minmax(0, 220px))",
        gap: 8,
        alignItems: "center",
      }}
    >
      {/* biome-ignore lint/performance/noImgElement: a fixture logo as the page header shows it */}
      <img src={src} width={36} height={36} alt={logo} style={{ borderRadius: "50%" }} />
      {PRICES.map((price) => (
        <PackFace key={price} price={price} {...seal} />
      ))}
    </section>
  );
}

export default function TokenSealDev() {
  if (process.env.NODE_ENV === "production") notFound();
  return (
    <main style={{ display: "grid", gap: 12, padding: 16, background: "#07090C" }}>
      {TOKEN_LOGOS.map((logo) => (
        <Row key={logo} logo={logo} />
      ))}
    </main>
  );
}
