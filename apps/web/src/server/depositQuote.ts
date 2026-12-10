import { ATTRIBUTION } from "@/lib/coingeckoCredit";
import { localMoney } from "@/lib/localMoney";
import {
  depositVerdict,
  isEstablished,
  type SafetyCheck,
  type VerdictKind,
  WSOL_MINT,
} from "@/lib/tokenVerdict";
import type { CoinGecko } from "./coingecko";

/** A USDC amount in an app's deposit token at CoinGecko's on-chain price, and whether the window may swap into it. */
export type DepositQuote = {
  mint: string;
  symbol: string;
  image?: string;
  decimals: number;
  /** The token's base units the USDC is worth; "0" when it has no market. */
  amount: string;
  /** The USDC's worth in US dollars, as the window writes it. */
  value: string;
  verdict: VerdictKind;
  reason: string;
  attribution: typeof ATTRIBUTION;
};

const shortMint = (mint: string) => `${mint.slice(0, 4)}…${mint.slice(-4)}`;

export async function readDepositQuote(
  request: { mint: string; usdc: bigint },
  deps: { coingecko: CoinGecko; now?: () => number },
): Promise<DepositQuote> {
  const now = (deps.now ?? Date.now)();
  const [markets, price] = await Promise.all([
    deps.coingecko.markets([request.mint]),
    deps.coingecko.usdcPrice("usd"),
  ]);
  const money = localMoney({ currency: "usd", locale: "en-US", usdcUsd: price.usd, usdcLocal: price.local });
  const usd = (Number(request.usdc) / 1e6) * price.usd;
  const found = markets.get(request.mint);
  const market = found?.decimals === undefined ? undefined : found;
  let safety: SafetyCheck | undefined;
  if (market && !isEstablished(request.mint)) {
    try {
      safety = (await deps.coingecko.safety(request.mint)) ?? "missing";
    } catch {
      safety = "unread";
    }
  }
  const verdict = depositVerdict({ mint: request.mint, market, safety, usd, now, money });
  const decimals = market?.decimals ?? 0;
  const amount = market ? BigInt(Math.floor((usd / market.priceUsd) * 10 ** decimals)) : 0n;
  return {
    mint: request.mint,
    symbol: found?.symbol || (request.mint === WSOL_MINT ? "SOL" : shortMint(request.mint)),
    ...(found?.image ? { image: found.image } : {}),
    decimals,
    amount: amount.toString(),
    value: money(usd),
    verdict: verdict.kind,
    reason: verdict.reason,
    attribution: ATTRIBUTION,
  };
}
