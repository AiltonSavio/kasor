// DEV ONLY: the Reveal with a real devnet Card (the invented Glimmer Otter stand-in) and no wallet, for design checks.
"use client";

import { notFound } from "next/navigation";
import { RevealScreen } from "@/components/RevealScreen";
import type { Reveal } from "@/lib/flow";

const reveal: Reveal = {
  packType: "onepiece_50",
  buyback: 51_000_000n,
  buybackEndsAt: undefined,
  card: {
    address: "HUVJkViaA5Ak6QGW34GJ4utvawfhYf54vcYBBkNM8C9V",
    name: "Glimmer Otter",
    imageUrl: "/slab-glimmer-otter.webp",
    insuredValue: 35,
    rarity: "Common",
  },
};

export default function Page() {
  if (process.env.NODE_ENV === "production") notFound();
  return <RevealScreen reveal={reveal} onKeep={() => {}} onSell={() => {}} />;
}
