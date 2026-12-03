export type Market = {
  symbol: string;
  priceUsd: number;
  reserveUsd: number;
  image?: string;
};

export type Safety = { honeypot: boolean; top10Pct?: number; firstPoolAt?: number };

export type SafetyCheck = Safety | "unread" | "missing" | "skipped";

export type VerdictInput = {
  mint: string;
  amount: bigint;
  decimals: number;
  frozen: boolean;
  market?: Market;
  safety?: SafetyCheck;
  gapUsd: number;
  now: number;
  money: (usd: number) => string;
};

export type VerdictKind = "can-pay" | "thin-market" | "cant-pay";
export type Verdict = {
  kind: VerdictKind;
  reason: string;
  valueUsd: number;
  costUsd?: number;
  spend?: bigint;
};

export const THRESHOLDS = {
  headroom: 0.03,
  thinImpact: 0.01,
  minMarketAgeMs: 72 * 3600_000,
  maxSafetyReads: 25,
  maxTop10Pct: 80,
} as const;

export const WSOL_MINT = "So11111111111111111111111111111111111111112";

export const ESTABLISHED: ReadonlySet<string> = new Set([
  WSOL_MINT,
  "Es9vMFrzaCERmJfrF4H2FYD4KCoNkY11McCe8BenwNYB",
]);

export const isEstablished = (mint: string) => ESTABLISHED.has(mint);

export function priceImpact(usd: number, reserveUsd: number): number {
  return usd / (reserveUsd / 2 + usd);
}

function hoursAgo(ms: number): string {
  const hours = Math.max(0, Math.floor(ms / 3600_000));
  if (hours === 0) return "within the hour";
  return `${hours} hour${hours === 1 ? "" : "s"} ago`;
}

const valueUsdOf = (input: VerdictInput) =>
  input.market ? (Number(input.amount) / 10 ** input.decimals) * input.market.priceUsd : 0;
const needUsdOf = (gapUsd: number) => gapUsd * (1 + THRESHOLDS.headroom);

export function needsSafetyRead(input: VerdictInput): boolean {
  return (
    !!input.market &&
    !input.frozen &&
    valueUsdOf(input) >= needUsdOf(input.gapUsd) &&
    !isEstablished(input.mint)
  );
}

function safetyProblem(safety: SafetyCheck | undefined, now: number): string | undefined {
  if (safety === undefined || safety === "unread")
    return "Its safety checks could not be read. Try again shortly.";
  if (safety === "skipped")
    return `Not checked: only your ${THRESHOLDS.maxSafetyReads} most valuable tokens are checked at once.`;
  if (safety === "missing") return "No safety checks are published for it.";
  if (safety.honeypot) return "It can be bought but not sold.";
  if (safety.firstPoolAt === undefined) return "No pool for it is listed, so its age is not known.";
  const ageMs = now - safety.firstPoolAt;
  if (ageMs < THRESHOLDS.minMarketAgeMs)
    return `Its market opened ${hoursAgo(ageMs)}: too new to trust its price.`;
  if (safety.top10Pct !== undefined && safety.top10Pct > THRESHOLDS.maxTop10Pct)
    return `Ten wallets hold ${Math.round(safety.top10Pct)}% of it, so its price is easy to move.`;
  return undefined;
}

export function verdictFor(input: VerdictInput): Verdict {
  const { market, gapUsd, money } = input;
  const valueUsd = valueUsdOf(input);
  const refuse = (reason: string): Verdict => ({ kind: "cant-pay", reason, valueUsd });
  if (!market) return refuse("No market trades it.");
  if (input.frozen) return refuse("It is frozen in your wallet, so it can't be sold.");
  const needUsd = needUsdOf(gapUsd);
  if (valueUsd < needUsd)
    return refuse(`Worth ${money(valueUsd)}. Covering the gap takes about ${money(needUsd)}.`);
  const problem = isEstablished(input.mint) ? undefined : safetyProblem(input.safety, input.now);
  if (problem) return refuse(problem);
  const impact = priceImpact(gapUsd, market.reserveUsd);
  const costUsd = gapUsd * (1 + impact);
  const spend = BigInt(Math.ceil((costUsd / market.priceUsd) * 10 ** input.decimals));
  if (impact > THRESHOLDS.thinImpact)
    return {
      kind: "thin-market",
      reason: `Its market holds ${money(market.reserveUsd)}. Selling about ${money(costUsd)} of it would move the price ${(impact * 100).toFixed(1)}%.`,
      valueUsd,
      costUsd,
      spend,
    };
  return {
    kind: "can-pay",
    reason: `Worth ${money(valueUsd)}. About ${money(costUsd)} of it covers the gap.`,
    valueUsd,
    costUsd,
    spend,
  };
}
