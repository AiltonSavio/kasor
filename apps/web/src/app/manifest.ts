import type { MetadataRoute } from "next";
import { PRODUCT_NAME } from "@/lib/brand";

const phoneShot = { sizes: "780x1688", type: "image/webp", form_factor: "narrow" } as const;

/**
 * The web app manifest: the name, the seal icons (`scripts/brand-seal.ts` writes them), the page's near-black, and what an
 * install prompt shows (ticket 105): the description and the screenshots `scripts/install-screenshots.mjs` takes.
 */
export default function manifest(): MetadataRoute.Manifest {
  return {
    id: "/",
    name: PRODUCT_NAME,
    short_name: PRODUCT_NAME,
    description:
      "Rip card packs, borrow against the Cards you pull, split a pack with friends and bet on predictions.",
    start_url: "/",
    scope: "/",
    display: "standalone",
    background_color: "#07090C",
    theme_color: "#07090C",
    icons: [
      { src: "/brand/kasor-seal-192.png", sizes: "192x192", type: "image/png", purpose: "any" },
      { src: "/brand/kasor-seal-512.png", sizes: "512x512", type: "image/png", purpose: "any" },
      { src: "/brand/kasor-seal.svg", sizes: "any", type: "image/svg+xml", purpose: "any" },
      { src: "/brand/kasor-seal-maskable-192.png", sizes: "192x192", type: "image/png", purpose: "maskable" },
      { src: "/brand/kasor-seal-maskable-512.png", sizes: "512x512", type: "image/png", purpose: "maskable" },
    ],
    screenshots: [
      { src: "/install/packs-phone.webp", ...phoneShot, label: "Choose a pack and rip it" },
      { src: "/install/pack-phone.webp", ...phoneShot, label: "What a pack holds and what you can borrow" },
      {
        src: "/install/split-phone.webp",
        ...phoneShot,
        label: "Split a pack: pick your answer, pay your share",
      },
      {
        src: "/install/packs-wide.webp",
        sizes: "1440x900",
        type: "image/webp",
        form_factor: "wide",
        label: "Kasor on a wide screen",
      },
    ],
  };
}
