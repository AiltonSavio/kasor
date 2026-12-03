import type { PredictChoice, PredictOption } from "./markets";

const MICRO = 1_000_000n;
export const MIN_ORDER = 5_000_000n;

export function formatCents(price: bigint): string {
  return `${((price + 5_000n) / 10_000n).toString()}¢`;
}

export function eventMode(choice: PredictChoice): "outcomes" | "strikes" {
  const numeric = choice.options.every((o) => /^[\d.,$ k]+$/i.test(o.label));
  return choice.kind === "crypto" && (choice.options.length > 2 || numeric) ? "strikes" : "outcomes";
}

function nearestToHalf(options: PredictOption[]): PredictOption {
  const gap = (o: PredictOption) => {
    const p = o.yesPriceUsd ?? o.noPriceUsd ?? 0n;
    return p > 500_000n ? p - 500_000n : 500_000n - p;
  };
  return options.reduce((best, o) => (gap(o) < gap(best) ? o : best), options[0]);
}

export type Outcome = { marketId: string; label: string; side: "yes" | "no"; price: bigint };

export function outcomesOf(choice: PredictChoice, strikeMarketId: string | undefined): Outcome[] {
  if (eventMode(choice) === "outcomes") {
    return choice.options.flatMap((o) =>
      o.yesPriceUsd === null
        ? []
        : [{ marketId: o.marketId, label: o.label, side: "yes" as const, price: o.yesPriceUsd }],
    );
  }
  const strike = choice.options.find((o) => o.marketId === strikeMarketId) ?? nearestToHalf(choice.options);
  const out: Outcome[] = [];
  if (strike.yesPriceUsd !== null)
    out.push({ marketId: strike.marketId, label: "Yes", side: "yes", price: strike.yesPriceUsd });
  if (strike.noPriceUsd !== null)
    out.push({ marketId: strike.marketId, label: "No", side: "no", price: strike.noPriceUsd });
  return out;
}

export type LeadPrice = { label: string; text: string; tone: "neutral" | "profit" | "loss" };

export function leadPrices(choice: PredictChoice): LeadPrice[] {
  if (eventMode(choice) === "outcomes") {
    return choice.options.flatMap((o) =>
      o.yesPriceUsd === null
        ? []
        : [{ label: o.label, text: formatCents(o.yesPriceUsd), tone: "neutral" as const }],
    );
  }
  const strike = nearestToHalf(choice.options);
  const out: LeadPrice[] = [];
  if (strike.yesPriceUsd !== null)
    out.push({ label: `${strike.label} Yes`, text: formatCents(strike.yesPriceUsd), tone: "profit" });
  if (strike.noPriceUsd !== null)
    out.push({ label: `${strike.label} No`, text: formatCents(strike.noPriceUsd), tone: "loss" });
  return out;
}

export function closesIn(closeTime: bigint, now: bigint): string {
  const seconds = Number(closeTime - now);
  if (seconds <= 0) return "closed";
  const days = Math.floor(seconds / 86_400);
  const hours = Math.floor((seconds % 86_400) / 3600);
  if (days > 0) return `closes in ${days}d ${hours}h`;
  if (hours > 0) return `closes in ${hours} h`;
  return `closes in ${Math.max(Math.floor(seconds / 60), 1)} min`;
}

export function contractsAtPrice(
  amount: bigint,
  price: bigint,
): { contractsMicro: bigint; payoutUsd: bigint } {
  const contractsMicro = ((amount * MICRO) / price / 10_000n) * 10_000n;
  return { contractsMicro, payoutUsd: contractsMicro };
}

export function betRange(range: { min: bigint; max: bigint }): { min: bigint; max: bigint } | undefined {
  const min = range.min > MIN_ORDER ? range.min : MIN_ORDER;
  return min > range.max ? undefined : { min, max: range.max };
}

export function formatContracts(micro: bigint): string {
  const hundredths = micro / 10_000n;
  const whole = hundredths / 100n;
  const frac = (hundredths % 100n).toString().padStart(2, "0").replace(/0$/, "");
  return frac === "" || frac === "0" ? `${whole}` : `${whole}.${frac}`;
}
