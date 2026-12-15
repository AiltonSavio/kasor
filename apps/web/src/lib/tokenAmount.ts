/**
 * How an amount of a token reads, the same on every screen: whole from 1,000 up ("9,256"), up to 2 places under 1,000
 * ("412.5"), up to 6 under 1 ("0.004213"). "down" for what she gets, "up" for the most she spends, so neither
 * promises more than the chain gives. "exact" keeps every base unit, for a figure a wallet is asked to approve.
 * It names no token: `TokenAmount` puts the token's icon after it.
 */
export function tokenFigure(units: bigint, decimals: number, how: "down" | "up" | "exact" = "down"): string {
  if (how === "exact") return decimalText(units, decimals);
  const one = 10n ** BigInt(decimals);
  const places = Math.min(decimals, units >= 1000n * one ? 0 : units >= one ? 2 : 6);
  const step = 10n ** BigInt(decimals - places);
  const kept = units / step + (how === "up" && units % step !== 0n ? 1n : 0n);
  return kept === 0n && units > 0n ? `<${decimalText(1n, places)}` : decimalText(kept, places);
}

function decimalText(scaled: bigint, places: number): string {
  const one = 10n ** BigInt(places);
  const whole = (scaled / one).toLocaleString("en-US");
  const fraction = (scaled % one).toString().padStart(places, "0").replace(/0+$/, "");
  return fraction ? `${whole}.${fraction}` : whole;
}

export function tokenAmount(units: bigint, decimals: number, symbol: string): string {
  return `${tokenFigure(units, decimals)} ${symbol}`;
}

export function exactToken(units: bigint, decimals: number, symbol: string): string {
  return `${tokenFigure(units, decimals, "exact")} ${symbol}`;
}
