"use client";

import { Badge } from "@/components/Badge";
import { CardImage } from "@/components/CardImage";
import { Stage } from "@/components/Stage";
import { KASOR_RIBBON, type Ribbon, ribbonOf } from "@/lib/ribbon";

/** A plain round token picture, drawn here so the fixture asks no image host. */
const MARK = `data:image/svg+xml,${encodeURIComponent(
  '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"><circle cx="32" cy="32" r="32" fill="#6b3fd4"/><circle cx="32" cy="27" r="13" fill="#fff"/><circle cx="32" cy="27" r="5" fill="#1c1c1c"/><path d="M14 52q18-14 36 0" stroke="#fff" stroke-width="6" fill="none"/></svg>',
)}`;

/** The longest line a ribbon prints: a long ticker, a price far under a cent and a three-figure fall. */
const LONG: Ribbon = ribbonOf({
  mint: "PuNch1111111111111111111111111111111111pump",
  symbol: "PUDGYPENGUINCLASSIC",
  image: MARK,
  priceUsd: 0.0000001234,
  change24h: -87.42,
});

const RIBBONS: Record<string, Ribbon> = { "ribbon-token-long": LONG, "ribbon-none": KASOR_RIBBON };

export const isRibbonFixture = (name: string) => name in RIBBONS;

/** The Card's stage with the ribbon fixed: a token's longest line, or Kasor's wordmark with no token. */
export function RibbonFixture({ name }: { name: string }) {
  return (
    <main className="screen">
      <Stage ribbon={RIBBONS[name]} badge={<Badge label="Buyback Price" amount="$51.00" />}>
        <CardImage card="ribbon-fixture" url="/slab-glimmer-otter.webp" name="Glimmer Otter" />
      </Stage>
    </main>
  );
}
