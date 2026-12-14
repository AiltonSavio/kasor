import { ATTRIBUTION } from "@/lib/coingeckoCredit";
import type { Attribution } from "@/lib/tokenPack/token";

export function CoinGeckoLink({ attribution = ATTRIBUTION }: { attribution?: Attribution }) {
  return (
    <a className="tk-credit" href={attribution.url} target="_blank" rel="noopener noreferrer">
      <span>Data powered by</span>
      {/* biome-ignore lint/performance/noImgElement: CoinGecko's own SVG lockup, shown at its size and never optimised */}
      <img src="/coingecko-api.svg" alt="CoinGecko API" width={110} height={20} />
    </a>
  );
}
