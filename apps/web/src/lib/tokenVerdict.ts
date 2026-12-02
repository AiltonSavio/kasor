/**
 * Whether a token the Player holds can pay the USDC they are short: "can pay", "thin market" or "can't pay", with a reason in
 * plain words. A pure function of CoinGecko's data, the holding and the gap; the thresholds below are the whole rule.
 */

/** What CoinGecko says about a token's market. */
export type Market = {
  symbol: string;
  priceUsd: number;
  /** The liquidity in all its pools, in dollars (`total_reserve_in_usd`). */
  reserveUsd: number;
  /** Its picture on CoinGecko's own image host, when it has one. */
  image?: string;
};

/**
 * CoinGecko's safety checks for a token: its flags (`/info`) and when the oldest of its listed pools opened (`/pools`, ms).
 * The oldest pool, not the top one: new pools, some claiming billions, pair with a token every hour (ticket 110 recorded
 * SOL's top pool as a day-old MONERO / SOL pool).
 */
export type Safety = { honeypot: boolean; top10Pct?: number; firstPoolAt?: number };

/**
 * A token's checks as the verdict sees them: read, or why not. "unread": the read failed; "missing": CoinGecko publishes
 * none; "skipped": over the number read per wallet. Undefined for a token that needs none (`needsSafetyRead`).
 */
export type SafetyCheck = Safety | "unread" | "missing" | "skipped";

export type VerdictInput = {
  mint: string;
  /** Base units held, and what can be spent of them (SOL keeps some for fees). */
  amount: bigint;
  decimals: number;
  /** The Player's token account is frozen: nothing can move it. */
  frozen: boolean;
  /** Undefined when CoinGecko knows no market for it. */
  market?: Market;
  safety?: SafetyCheck;
  gapUsd: number;
  now: number;
  /** Dollars in the Player's own currency: "R$ 68,20". */
  money: (usd: number) => string;
};

export type VerdictKind = "can-pay" | "thin-market" | "cant-pay";
export type Verdict = {
  kind: VerdictKind;
  reason: string;
  valueUsd: number;
  /** About what the gap costs in dollars, with the price the sale itself moves. */
  costUsd?: number;
  /** About how much of the token that is, in base units. */
  spend?: bigint;
};

export const THRESHOLDS = {
  /** The token must be worth the gap and 3% more: the most the swap may slip (1%), its fees, and the price moving before approval. */
  headroom: 0.03,
  /** A sale expected to move the price more than 1% is a thin market: the swap is quoted with at most 1% of slip. */
  thinImpact: 0.01,
  /** A token whose oldest pool opened under three days ago is too easy to price falsely. */
  minMarketAgeMs: 72 * 3600_000,
  /**
   * Safety checks read per wallet, the most valuable tokens first: each costs two requests, kept five minutes. 25 is 50 of
   * the Analyst key's 500 a minute; at 10, a live wallet of tokenized stocks left 9 worth R$700 to R$2,200 unchecked.
   */
  maxSafetyReads: 25,
  /** Ten wallets holding more than 80% can move the price at will. */
  maxTop10Pct: 80,
} as const;

export const WSOL_MINT = "So11111111111111111111111111111111111111112";

/** SOL and USDT: their pools and holders say nothing about them (exchanges hold most SOL; new pools pair with it hourly). */
export const ESTABLISHED: ReadonlySet<string> = new Set([
  WSOL_MINT,
  "Es9vMFrzaCERmJfrF4H2FYD4KCoNkY11McCe8BenwNYB",
]);

/** An established token skips the safety rules and needs no safety read. */
export const isEstablished = (mint: string) => ESTABLISHED.has(mint);

/**
 * The price a sale of `usd` moves a market holding `reserveUsd` in all, as a constant-product pool would: half the reserve
 * on each side. CoinGecko gives the reserve, not the slip for a size; the swap quote gives the exact slip later.
 */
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

/** Whether the verdict waits on the token's safety checks: it passed every earlier rule and is not established. */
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
