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
  /** When its main pool opened (ms), if known. */
  marketOpenedAt?: number;
};

/** CoinGecko's safety flags for a token (`/info`). */
export type Safety = { freezeAuthority: boolean; honeypot: boolean; top10Pct?: number };

export type VerdictInput = {
  mint: string;
  /** Base units held, and what can be spent of them (SOL keeps some for fees). */
  amount: bigint;
  decimals: number;
  /** The Player's token account is frozen: nothing can move it. */
  frozen: boolean;
  /** Undefined when CoinGecko knows no market for it. */
  market?: Market;
  /**
   * Undefined when not read (an established token, or one already refused by an earlier rule); "unread" when the read
   * failed; "missing" when CoinGecko publishes none for it.
   */
  safety?: Safety | "unread" | "missing";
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
  /** A market younger than three days is too easy to price falsely. */
  minMarketAgeMs: 72 * 3600_000,
  /** Ten wallets holding more than 80% can move the price at will. */
  maxTop10Pct: 80,
} as const;

/** SOL and USDT: their pools and holders say nothing about them (exchanges hold most SOL; new pools pair with it hourly). */
export const ESTABLISHED: ReadonlySet<string> = new Set([
  "So11111111111111111111111111111111111111112",
  "Es9vMFrzaCERmJfrF4H2FYD4KCoNkY11McCe8BenwNYB",
]);

/** An established token skips the market-age and safety rules, and needs no `/info` read. */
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

export function verdictFor(input: VerdictInput): Verdict {
  const { market, gapUsd, money } = input;
  const valueUsd = market ? (Number(input.amount) / 10 ** input.decimals) * market.priceUsd : 0;
  const refuse = (reason: string): Verdict => ({ kind: "cant-pay", reason, valueUsd });
  if (!market) return refuse("No market trades it.");
  if (input.frozen) return refuse("It is frozen in your wallet, so it can't be sold.");
  const needUsd = gapUsd * (1 + THRESHOLDS.headroom);
  if (valueUsd < needUsd)
    return refuse(`Worth ${money(valueUsd)}. Covering the gap takes about ${money(needUsd)}.`);
  if (!isEstablished(input.mint)) {
    const ageMs = market.marketOpenedAt === undefined ? undefined : input.now - market.marketOpenedAt;
    if (ageMs !== undefined && ageMs < THRESHOLDS.minMarketAgeMs)
      return refuse(`Its market opened ${hoursAgo(ageMs)}: too new to trust its price.`);
    const { safety } = input;
    if (safety === "unread") return refuse("Its safety checks could not be read. Try again shortly.");
    if (safety === "missing") return refuse("No safety checks are published for it.");
    if (safety?.honeypot) return refuse("It can be bought but not sold.");
    if (safety?.freezeAuthority) return refuse("Its issuer can freeze it in any wallet.");
    if (safety?.top10Pct !== undefined && safety.top10Pct > THRESHOLDS.maxTop10Pct)
      return refuse(`Ten wallets hold ${Math.round(safety.top10Pct)}% of it, so its price is easy to move.`);
  }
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
