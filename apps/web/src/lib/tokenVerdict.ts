export type Market = {
  name?: string;
  symbol: string;
  priceUsd: number;
  /** Money traded in it across its pools in the last 24 hours. */
  volume24hUsd?: number;
  /** Its market cap in dollars; its fully diluted value when CoinGecko gives no market cap. */
  marketCapUsd?: number;
  /** Its price's change over 24 hours, in percent, from its deepest pool that prices it (not one that only quotes it). */
  change24h?: number;
  /** CoinGecko lists it as a coin (`coingecko_coin_id`), not only as a token in a pool. */
  listed?: boolean;
  reserveUsd: number;
  /** The reserve of the top pool CoinGecko lists for it, in dollars. Its most traded pool, not always its largest. */
  topPoolUsd?: number;
  image?: string;
  /** The mint's decimals, as CoinGecko lists them. */
  decimals?: number;
};

/**
 * What CoinGecko publishes about holding a token: who holds it, what its creator can still do and how old its market
 * is. It is read where a Player enters a token (a sale into it, a deposit in it), never to pay with one: a payment sells
 * the token for USDC in the Player's own wallet, so only the swap can cost her. A field CoinGecko leaves out is judged
 * without. There is no honeypot flag: CoinGecko answers "unknown" for every Solana token.
 */
export type Safety = {
  /** CoinGecko's GeckoTerminal trust score, 0 to 100. */
  trustScore?: number;
  mintAuthority?: boolean;
  freezeAuthority?: boolean;
  holders?: number;
  top10Pct?: number;
  firstPoolAt?: number;
};

export type SafetyCheck = Safety | "unread" | "missing";

export type VerdictInput = {
  mint: string;
  amount: bigint;
  decimals: number;
  frozen: boolean;
  market?: Market;
  gapUsd: number;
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
  maxTop10Pct: 80,
  minTrustScore: 50,
  /** From this trust score a mint or freeze authority alone does not refuse: bridged tokens (Wormhole's WETH) keep one. */
  trustedScore: 70,
  minHolders: 500,
  /** The most a swap may move a token's price: past it, a token can't pay and can't be swapped into. */
  maxImpact: 0.05,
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

/**
 * What a token's creator can still do to it, said beside a sale into it: mint more, or freeze it in a wallet, when
 * CoinGecko does not score it as trusted (a bridged token keeps an authority). It stops nothing: selling into the
 * token is the Player's choice. A token whose checks can't be read says nothing.
 */
export function creatorPowers(
  mint: string,
  symbol: string,
  safety: SafetyCheck | undefined,
): string | undefined {
  if (isEstablished(mint) || typeof safety !== "object") return undefined;
  if (safety.trustScore !== undefined && safety.trustScore >= THRESHOLDS.trustedScore) return undefined;
  const powers = [
    safety.mintAuthority && `${symbol}'s creator can still mint more of it.`,
    safety.freezeAuthority && `${symbol}'s creator can freeze it in your wallet.`,
  ].filter((said) => typeof said === "string");
  return powers.length ? powers.join(" ") : undefined;
}

export function safetyProblem(safety: SafetyCheck | undefined, now: number): string | undefined {
  if (safety === undefined || safety === "unread")
    return "Its safety checks could not be read. Try again shortly.";
  if (safety === "missing") return "No safety checks are published for it.";
  if (safety.firstPoolAt === undefined) return "No pool for it is listed, so its age is not known.";
  const ageMs = now - safety.firstPoolAt;
  if (ageMs < THRESHOLDS.minMarketAgeMs)
    return `Its market opened ${hoursAgo(ageMs)}: too new to trust its price.`;
  if (safety.top10Pct !== undefined && safety.top10Pct > THRESHOLDS.maxTop10Pct)
    return `Ten wallets hold ${Math.round(safety.top10Pct)}% of it, so its price is easy to move.`;
  const trusted = safety.trustScore !== undefined && safety.trustScore >= THRESHOLDS.trustedScore;
  if (safety.mintAuthority && !trusted)
    return "Its creator can still mint more of it, which would cut its price.";
  if (safety.freezeAuthority && !trusted)
    return "Its creator can freeze it, so it could be stuck in your wallet.";
  if (safety.trustScore !== undefined && safety.trustScore < THRESHOLDS.minTrustScore)
    return `CoinGecko scores its trust ${Math.round(safety.trustScore)} of 100: too low to pay with.`;
  if (safety.holders !== undefined && safety.holders < THRESHOLDS.minHolders)
    return `Only ${safety.holders.toLocaleString("en-US")} wallets hold it: too few for a fair price.`;
  return undefined;
}

/**
 * Whether a token the Player holds can pay: it has a market, her account for it is not frozen, it is worth the gap
 * with the swap's headroom, and selling that much moves its price no more than `maxImpact`. Nothing about holding the
 * token decides (`Safety`): she leaves it. The swap's own quote is measured again before she signs, and held to this
 * estimate (`quoteSwap`).
 */
export function verdictFor(input: VerdictInput): Verdict {
  const { market, gapUsd, money } = input;
  if (!market) return { kind: "cant-pay", reason: "No market trades it.", valueUsd: 0 };
  const valueUsd = (Number(input.amount) / 10 ** input.decimals) * market.priceUsd;
  const refuse = (reason: string): Verdict => ({ kind: "cant-pay", reason, valueUsd });
  if (input.frozen) return refuse("It is frozen in your wallet, so it can't be sold.");
  const needUsd = gapUsd * (1 + THRESHOLDS.headroom);
  if (valueUsd < needUsd)
    return refuse(`Worth ${money(valueUsd)}. Covering the gap takes about ${money(needUsd)}.`);
  // An established token's top pool says nothing about it: new pools claiming billions pair with SOL every hour.
  const topPoolUsd = isEstablished(input.mint) ? 0 : (market.topPoolUsd ?? 0);
  // CoinGecko's two figures disagree and neither is the pool a route will use, so the larger one is taken: this only
  // sorts the list, and Jupiter's measure of the real route refuses at the quote.
  const depthUsd = Math.max(topPoolUsd, market.reserveUsd);
  const impact = priceImpact(gapUsd, depthUsd);
  const costUsd = gapUsd * (1 + impact);
  const spend = BigInt(Math.ceil((costUsd / market.priceUsd) * 10 ** input.decimals));
  const moves = `Its market holds ${money(depthUsd)}. Selling about ${money(costUsd)} of it would move the price ${(impact * 100).toFixed(1)}%`;
  if (impact > THRESHOLDS.maxImpact) return refuse(`${moves}: too much to pay with.`);
  if (impact > THRESHOLDS.thinImpact)
    return { kind: "thin-market", reason: `${moves}.`, valueUsd, costUsd, spend };
  return {
    kind: "can-pay",
    reason: `Worth ${money(valueUsd)}. About ${money(costUsd)} of it covers the gap.`,
    valueUsd,
    costUsd,
    spend,
  };
}

export type DepositTokenInput = {
  mint: string;
  market?: Market;
  safety?: SafetyCheck;
  /** What the Player would swap into the token, in US dollars. */
  usd: number;
  now: number;
  money: (usd: number) => string;
};

/**
 * Whether USDC can be swapped into an app's deposit token. The Player enters the token, so its `Safety` decides here
 * beside its market's depth. Past `maxImpact` it can't, since the swap itself would be refused.
 */
export function depositTokenVerdict(input: DepositTokenInput): { kind: VerdictKind; reason: string } {
  const { market, money, usd } = input;
  if (!market) return { kind: "cant-pay", reason: "No market trades it." };
  const problem = isEstablished(input.mint) ? undefined : safetyProblem(input.safety, input.now);
  if (problem) return { kind: "cant-pay", reason: problem };
  const impact = priceImpact(usd, market.reserveUsd);
  const depth = `Its market holds ${money(market.reserveUsd)}. Buying ${money(usd)} of it would move the price ${(impact * 100).toFixed(1)}%.`;
  if (impact > THRESHOLDS.maxImpact) return { kind: "cant-pay", reason: depth };
  if (impact > THRESHOLDS.thinImpact) return { kind: "thin-market", reason: depth };
  return { kind: "can-pay", reason: `Worth ${money(usd)} at CoinGecko's price.` };
}
