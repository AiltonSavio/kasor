import type { MetadataRoute } from "next";
import { HOME, mintPath, TOKENS } from "@/lib/routes";
import { coinRoutes } from "@/server/coinRoutes";
import type { ChipCoin } from "@/server/coins/coinRange";
import { siteUrl } from "@/server/siteUrl";

export const dynamic = "force-dynamic";

/** List the public tokens featured on the finder, using its existing cached read. */
export default async function sitemap(): Promise<MetadataRoute.Sitemap> {
  const site = await siteUrl();
  if (!site) return [];
  const paths = new Set([HOME, TOKENS]);
  const response = await coinRoutes.trending(new Request(new URL("/api/coins/trending", site)));
  if (response.ok) {
    const { coins } = (await response.json()) as { coins: ChipCoin[] };
    for (const coin of coins) paths.add(mintPath(coin.mint));
  }
  return [...paths].map((path) => ({ url: new URL(path, site).href }));
}
