// DEV ONLY: the Reveal with a real devnet Card (saved from a 2026-11-22 pull) and no wallet, for design checks.
"use client";

import { notFound } from "next/navigation";
import { RevealScreen } from "@/components/App";
import type { Reveal } from "@/lib/flow";

const reveal: Reveal = {
  packType: "onepiece_50",
  buyback: 29_750_000n,
  buybackEndsAt: undefined,
  card: {
    address: "HUVJkViaA5Ak6QGW34GJ4utvawfhYf54vcYBBkNM8C9V",
    name: "2024 #013 Portgas D. Ace PSA 9 J",
    imageUrl: "https://dq63y5568o1bp.cloudfront.net/kCmDgMM37Sy2GvEgwZUB-xTKigGw9B7CK0raY6E9jpc",
    insuredValue: 35,
    rarity: "Common",
  },
};

export default function Page() {
  if (process.env.NODE_ENV === "production") notFound();
  return <RevealScreen reveal={reveal} onKeep={() => {}} onSell={() => {}} />;
}
