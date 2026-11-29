import type { PredictChoice, PredictOption } from "./markets";

const MICRO = 1_000_000n;
/** The smallest prediction order, $5. */
export const MIN_ORDER = 5_000_000n;

/** "54¢": a price in USD micro-units as whole cents, halves up. */
export function formatCents(price: bigint): string {
  return `${((price + 5_000n) / 10_000n).toString()}¢`;
}

/**
 * How an event is chosen between. A game, or an Up-or-Down event, has two options and each is an outcome. A price event has several
 * strikes: the Player picks a strike, then Yes or No on it.
 */
export function eventMode(choice: PredictChoice): "outcomes" | "strikes" {
  const numeric = choice.options.every((o) => /^[\d.,$ k]+$/i.test(o.label));
  return choice.kind === "crypto" && (choice.options.length > 2 || numeric) ? "strikes" : "outcomes";
}

/** The option whose Yes price is closest to 50 cents: the most undecided strike, used as the one shown first. */
function nearestToHalf(options: PredictOption[]): PredictOption {
  const gap = (o: PredictOption) => {
    const p = o.yesPriceUsd ?? o.noPriceUsd ?? 0n;
    return p > 500_000n ? p - 500_000n : 500_000n - p;
  };
  return options.reduce((best, o) => (gap(o) < gap(best) ? o : best), options[0]);
}

export type Outcome = { marketId: string; label: string; side: "yes" | "no"; price: bigint };

/** The two buttons of step two: each is one market and one side with a price. In strike mode they are Yes and No of the chosen strike. */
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

/** The prices a list row leads with: both teams, or Yes and No of the strike nearest 50 cents. */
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

/** "closes in 5 h", "closes in 1d 2h", "closes in 40 min". */
export function closesIn(closeTime: bigint, now: bigint): string {
  const seconds = Number(closeTime - now);
  if (seconds <= 0) return "closed";
  const days = Math.floor(seconds / 86_400);
  const hours = Math.floor((seconds % 86_400) / 3600);
  if (days > 0) return `closes in ${days}d ${hours}h`;
  if (hours > 0) return `closes in ${hours} h`;
  return `closes in ${Math.max(Math.floor(seconds / 60), 1)} min`;
}

/** What an amount buys at a price before any fee, in micro-contracts, rounded down to 0.01 of a contract; each pays $1 if right. */
export function contractsAtPrice(
  amount: bigint,
  price: bigint,
): { contractsMicro: bigint; payoutUsd: bigint } {
  const contractsMicro = ((amount * MICRO) / price / 10_000n) * 10_000n;
  return { contractsMicro, payoutUsd: contractsMicro };
}

/** The amount's bounds on the Predictions tab: the Loan's own, with the lowest raised to the smallest order. */
export function betRange(range: { min: bigint; max: bigint }): { min: bigint; max: bigint } | undefined {
  const min = range.min > MIN_ORDER ? range.min : MIN_ORDER;
  return min > range.max ? undefined : { min, max: range.max };
}

/** A number of contracts as the Player reads it: "14.32", at most two decimals, none when whole. */
export function formatContracts(micro: bigint): string {
  const hundredths = micro / 10_000n;
  const whole = hundredths / 100n;
  const frac = (hundredths % 100n).toString().padStart(2, "0").replace(/0$/, "");
  return frac === "" || frac === "0" ? `${whole}` : `${whole}.${frac}`;
}
