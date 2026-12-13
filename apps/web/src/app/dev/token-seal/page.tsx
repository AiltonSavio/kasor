"use client";

import { notFound } from "next/navigation";
import { PackFace } from "@/components/PackArt";
import { pouchFor } from "@/lib/pouches";
import { tokenSeal } from "@/lib/tokenMedallion";

/** A token's mark with a square, a round and a transparent logo on a pale, a gold and a dark Pack. */
const TOKEN_LOGOS = ["square", "round", "transparent"] as const;
const PRICES = [5000, 50, 2500] as const;

function Row({ logo }: { logo: (typeof TOKEN_LOGOS)[number] }) {
  const src = `/dev/token-logos/${logo}.png`;
  const seal = tokenSeal(src);
  return (
    <section data-logo={logo} style={{ display: "grid", gap: 12 }}>
      {/* biome-ignore lint/performance/noImgElement: a fixture logo as the page header shows it */}
      <img src={src} width={52} height={52} alt={logo} style={{ borderRadius: "50%" }} />
      <div style={{ display: "grid", gridTemplateColumns: "repeat(3, minmax(0, 220px))", gap: 12 }}>
        {PRICES.map((price) => (
          <PackFace
            key={price}
            src={pouchFor(price).src}
            price={price}
            sealPath={seal.path}
            sealImage={seal.image}
          />
        ))}
      </div>
    </section>
  );
}

export default function TokenSealDev() {
  if (process.env.NODE_ENV === "production") notFound();
  return (
    <main style={{ display: "grid", gap: 24, padding: 16, background: "#07090C" }}>
      {TOKEN_LOGOS.map((logo) => (
        <Row key={logo} logo={logo} />
      ))}
    </main>
  );
}
