import { MARKETS, type MarketKey } from "@/lib/markets";

export function MarketLogo({ market, size = 28 }: { market: MarketKey; size?: number }) {
  return (
    // biome-ignore lint/performance/noImgElement: a small static SVG served from public/assets
    <img
      className="market-logo"
      src={MARKETS[market].logo}
      alt={`${market} logo`}
      width={size}
      height={size}
      draggable={false}
    />
  );
}
