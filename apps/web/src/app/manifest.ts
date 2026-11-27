import type { MetadataRoute } from "next";
import { PRODUCT_NAME } from "@/lib/brand";

/** The web app manifest: the name, the seal icons (`scripts/brand-seal.ts` writes them) and the page's near-black. */
export default function manifest(): MetadataRoute.Manifest {
  return {
    name: PRODUCT_NAME,
    short_name: PRODUCT_NAME,
    start_url: "/",
    display: "standalone",
    background_color: "#07090C",
    theme_color: "#07090C",
    icons: [
      { src: "/brand/kasor-seal-192.png", sizes: "192x192", type: "image/png" },
      { src: "/brand/kasor-seal-512.png", sizes: "512x512", type: "image/png" },
      { src: "/brand/kasor-seal.svg", sizes: "any", type: "image/svg+xml" },
    ],
  };
}
