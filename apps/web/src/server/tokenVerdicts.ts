import { ATTRIBUTION } from "@/lib/coingeckoCredit";
import { NETWORKS } from "@/lib/config";
import { localMoney, shortOf } from "@/lib/localMoney";
import {
  needsSafetyRead,
  type SafetyCheck,
  THRESHOLDS,
  type VerdictInput,
  type VerdictKind,
  verdictFor,
  WSOL_MINT,
} from "@/lib/tokenVerdict";
import { previewAmount } from "@/lib/walletPreview";
import type { CoinGecko } from "./coingecko";

/**
 * For a mainnet wallet and an amount of USDC due: what it is short, and for each token it holds the value, whether it can
 * pay the gap and why, in the Player's currency. Holdings come from Solana RPC; prices, liquidity and safety flags from
 * CoinGecko. Read-only: nothing here signs or sends.
 */

/** A JSON-RPC call's `result`. */
export type Rpc = (method: string, params: unknown[]) => Promise<unknown>;

const USDC = NETWORKS.mainnet.usdcMint;
const TOKEN_PROGRAMS = [
  "TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA",
  "TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb",
];
/** SOL left in the wallet for the swap's fees and any account it opens. */
export const SOL_KEPT_LAMPORTS = 20_000_000n;
/**
 * Tokens priced per wallet (three `tokens/multi` requests at most), SOL first. Their values are unknown until priced, so a
 * wallet full of airdrops is cut in the order RPC lists them, and the report says how many were left out.
 */
const MAX_TOKENS = 90;

export { ATTRIBUTION };

export type TokenVerdict = {
  mint: string;
  symbol: string;
  /** CoinGecko's picture of it, when it has one. */
  image?: string;
  /** Base units that can be spent (SOL less what is kept for fees). */
  amount: string;
  decimals: number;
  valueUsd: number;
  /** The value in the Player's currency. */
  value: string;
  verdict: VerdictKind;
  reason: string;
  /** About how much of the token covers the gap, in base units, where it can pay or the market is thin. */
  spend?: string;
  /** What that costs in the Player's currency. */
  cost?: string;
  /** Market value of the buffered input used by the preview, in the requested currency. */
  previewCost?: string;
};

export type VerdictsReport = {
  wallet: string;
  /** USDC base units. */
  due: string;
  usdcHeld: string;
  short: string;
  /** The gap in the Player's currency. */
  gap: string;
  /** The whole amount due in the Player's currency: a Pack's price, a Loan's debt. */
  dueLocal: string;
  /** The USDC the wallet holds, in the Player's currency. */
  heldLocal: string;
  currency: string;
  tokens: TokenVerdict[];
  /** Tokens held but not priced: past the first 90. */
  notListed: number;
  attribution: typeof ATTRIBUTION;
};

type Holding = { mint: string; amount: bigint; decimals: number; frozen: boolean };
type Raw = Record<string, unknown>;
const obj = (v: unknown): Raw | undefined => (v && typeof v === "object" ? (v as Raw) : undefined);

/** SOL (less what is kept for fees, with any wrapped SOL), USDC, and every other token with decimals and a balance. */
async function readHoldings(
  wallet: string,
  rpc: Rpc,
): Promise<{ usdc: bigint; holdings: Holding[]; notListed: number }> {
  const [balance, ...accounts] = await Promise.all([
    rpc("getBalance", [wallet, { commitment: "confirmed" }]),
    ...TOKEN_PROGRAMS.map((programId) =>
      rpc("getTokenAccountsByOwner", [
        wallet,
        { programId },
        { encoding: "jsonParsed", commitment: "confirmed" },
      ]),
    ),
  ]);
  const lamports = BigInt(Number(obj(balance)?.value ?? 0));
  // Per mint: what can move, and what sits in frozen accounts. A token only held frozen is listed as frozen.
  const byMint = new Map<string, { decimals: number; free: bigint; locked: bigint }>([
    [
      WSOL_MINT,
      { decimals: 9, free: lamports > SOL_KEPT_LAMPORTS ? lamports - SOL_KEPT_LAMPORTS : 0n, locked: 0n },
    ],
  ]);
  for (const list of accounts) {
    const entries = obj(list)?.value;
    for (const entry of Array.isArray(entries) ? entries : []) {
      const info = obj(obj(obj(obj(obj(entry)?.account)?.data)?.parsed)?.info);
      const tokenAmount = obj(info?.tokenAmount);
      if (typeof info?.mint !== "string" || typeof tokenAmount?.amount !== "string") continue;
      const amount = BigInt(tokenAmount.amount);
      const decimals = Number(tokenAmount.decimals);
      if (amount === 0n || !(decimals > 0)) continue;
      const held = byMint.get(info.mint) ?? { decimals, free: 0n, locked: 0n };
      if (info.state === "frozen") held.locked += amount;
      else held.free += amount;
      byMint.set(info.mint, held);
    }
  }
  const usdc = byMint.get(USDC)?.free ?? 0n;
  byMint.delete(USDC);
  const held = [...byMint]
    .map(([mint, h]) => ({ mint, decimals: h.decimals, frozen: h.free === 0n, amount: h.free || h.locked }))
    .filter((h) => h.amount > 0n);
  return { usdc, holdings: held.slice(0, MAX_TOKENS), notListed: Math.max(0, held.length - MAX_TOKENS) };
}

const shortMint = (mint: string) => `${mint.slice(0, 4)}…${mint.slice(-4)}`;
const ORDER: Record<VerdictKind, number> = { "can-pay": 0, "thin-market": 1, "cant-pay": 2 };

export async function readVerdicts(
  request: { wallet: string; due: bigint; currency: string; locale: string },
  deps: { coingecko: CoinGecko; rpc: Rpc; now?: () => number },
): Promise<VerdictsReport> {
  const now = (deps.now ?? Date.now)();
  const [{ usdc, holdings, notListed }, price] = await Promise.all([
    readHoldings(request.wallet, deps.rpc),
    deps.coingecko.usdcPrice(request.currency),
  ]);
  const money = localMoney({ ...request, usdcUsd: price.usd, usdcLocal: price.local });
  const short = shortOf(request.due, usdc);
  const usdOf = (units: bigint) => (Number(units) / 1e6) * price.usd;
  const gapUsd = usdOf(short);
  const report = {
    wallet: request.wallet,
    due: request.due.toString(),
    usdcHeld: usdc.toString(),
    short: short.toString(),
    gap: money(gapUsd),
    dueLocal: money(usdOf(request.due)),
    heldLocal: money(usdOf(usdc)),
    currency: request.currency,
    notListed,
    attribution: ATTRIBUTION,
  };
  if (short === 0n) return { ...report, tokens: [] };

  const markets = await deps.coingecko.markets(holdings.map((h) => h.mint));
  const inputs = holdings.map(
    (h): VerdictInput => ({ ...h, market: markets.get(h.mint), gapUsd, now, money }),
  );

  // Safety checks are read only for a token every other rule let through, the most valuable first, up to the cap.
  const toCheck = inputs
    .filter(needsSafetyRead)
    .map((input) => ({ input, valueUsd: verdictFor({ ...input, safety: "skipped" }).valueUsd }))
    .sort((a, b) => b.valueUsd - a.valueUsd);
  const checks = new Map<string, SafetyCheck>();
  await Promise.all(
    toCheck.map(async ({ input }, i) => {
      if (i >= THRESHOLDS.maxSafetyReads) return checks.set(input.mint, "skipped");
      try {
        checks.set(input.mint, (await deps.coingecko.safety(input.mint)) ?? "missing");
      } catch {
        checks.set(input.mint, "unread");
      }
    }),
  );

  const tokens = inputs
    .map((input) => {
      const v = verdictFor({ ...input, safety: checks.get(input.mint) });

      return {
        mint: input.mint,
        symbol: input.market?.symbol || (input.mint === WSOL_MINT ? "SOL" : shortMint(input.mint)),
        ...(input.market?.image ? { image: input.market.image } : {}),
        amount: input.amount.toString(),
        decimals: input.decimals,
        valueUsd: v.valueUsd,
        value: money(v.valueUsd),
        verdict: v.kind,
        reason: v.reason,
        ...(v.kind !== "cant-pay" && v.spend !== undefined && v.costUsd !== undefined
          ? {
              spend: v.spend.toString(),
              cost: money(v.costUsd),
              previewCost: money(
                v.valueUsd * (Number(previewAmount(v.spend, input.amount)) / Number(input.amount)),
              ),
            }
          : {}),
      } satisfies TokenVerdict;
    })
    .sort((a, b) => ORDER[a.verdict] - ORDER[b.verdict] || b.valueUsd - a.valueUsd);
  return { ...report, tokens };
}
