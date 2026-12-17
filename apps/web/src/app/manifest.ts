import type { MetadataRoute } from "next";
import { PRODUCT_LINE, PRODUCT_NAME } from "@/lib/brand";
import { NETWORK } from "@/lib/config";
import { networkHides } from "@/lib/hidden";

const phoneShot = { sizes: "780x1688", type: "image/webp", form_factor: "narrow" } as const;
const wideShot = { sizes: "1440x900", type: "image/webp", form_factor: "wide" } as const;

// Taken on devnet, where every choice is on: they show Pack Split, and the three Pack views also show Borrow.
const ALL_CHOICES: MetadataRoute.Manifest["screenshots"] = [
  { src: "/install/packs-phone.webp", ...phoneShot, label: "Choose a pack and rip it" },
  { src: "/install/pack-phone.webp", ...phoneShot, label: "What a pack holds and what you can borrow" },
  { src: "/install/split-phone.webp", ...phoneShot, label: "Split a pack: pick your answer, pay your share" },
  { src: "/install/packs-wide.webp", ...wideShot, label: "Kasor on a wide screen" },
];
// Taken on kasor.app (`scripts/install-screenshots.mjs` against the mainnet site), where Packs are the only choice.
const PACKS_ONLY: MetadataRoute.Manifest["screenshots"] = [
  { src: "/install/mainnet/packs-phone.webp", ...phoneShot, label: "Choose a pack and rip it" },
  { src: "/install/mainnet/pack-phone.webp", ...phoneShot, label: "What a pack holds" },
  { src: "/install/mainnet/packs-wide.webp", ...wideShot, label: "Kasor on a wide screen" },
];

export default function manifest(): MetadataRoute.Manifest {
  const packsOnly = networkHides(NETWORK, "split") || networkHides(NETWORK, "borrow");
  return {
    id: "/",
    name: PRODUCT_NAME,
    short_name: PRODUCT_NAME,
    description: PRODUCT_LINE,
    start_url: "/",
    scope: "/",
    display: "standalone",
    background_color: "#07090C",
    theme_color: "#07090C",
    icons: [
      { src: "/brand/kasor-seal-192.png", sizes: "192x192", type: "image/png", purpose: "any" },
      { src: "/brand/kasor-seal-512.png", sizes: "512x512", type: "image/png", purpose: "any" },
      { src: "/brand/kasor-seal-maskable-192.png", sizes: "192x192", type: "image/png", purpose: "maskable" },
      { src: "/brand/kasor-seal-maskable-512.png", sizes: "512x512", type: "image/png", purpose: "maskable" },
    ],
    screenshots: packsOnly ? PACKS_ONLY : ALL_CHOICES,
  };
}
