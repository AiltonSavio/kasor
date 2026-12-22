import { PRICE_CREDIT } from "@/lib/coingeckoCredit";

export function CoinGeckoWords({ className = "cg-words" }: { className?: string }) {
  return (
    <a className={className} href={PRICE_CREDIT.url} target="_blank" rel="noopener noreferrer">
      {PRICE_CREDIT.text}
    </a>
  );
}
