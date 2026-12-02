import { NETWORKS } from "@/lib/config";
import { localMoney, shortOf } from "@/lib/localMoney";
import { isEstablished, type Safety, type VerdictKind, verdictFor } from "@/lib/tokenVerdict";
import type { CoinGecko } from "./coingecko";

/**
 * For a mainnet wallet and an amount of USDC due: what it is short, and for each token it holds the value, whether it can
 * pay the gap and why, in the Player's currency. Holdings come from Solana RPC; prices, liquidity and safety flags from
 * CoinGecko. Read-only: nothing here signs or sends.
 */

/** A JSON-RPC call's `result`. */
export type Rpc = (method: string, params: unknown[]) => Promise<unknown>;

const USDC = NETWORKS.mainnet.usdcMint;
const WSOL = "So11111111111111111111111111111111111111112";
const TOKEN_PROGRAMS = [
  "TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA",
  "TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb",
];
/** SOL left in the wallet for the swap's fees and any account it opens. */
export const SOL_KEPT_LAMPORTS = 20_000_000n;
/** Tokens priced per wallet (three `tokens/multi` requests at most); a wallet full of airdrops is cut here. */
const MAX_TOKENS = 90;
/** `/info` reads per wallet: each is a request against the plan's per-minute limit. */
const MAX_SAFETY_READS = 10;

export const ATTRIBUTION = {
  text: "Powered by CoinGecko API",
  url: "https://www.coingecko.com/en/api?utm_source=kasor&utm_medium=referral",
} as const;

export type TokenVerdict = {
  mint: string;
  symbol: string;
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
};

export type VerdictsReport = {
  wallet: string;
  /** USDC base units. */
  due: string;
  usdcHeld: string;
  short: string;
  /** The gap in the Player's currency. */
  gap: string;
  currency: string;
  tokens: TokenVerdict[];
  attribution: typeof ATTRIBUTION;
};

type Holding = { mint: string; amount: bigint; decimals: number; frozen: boolean };
type Raw = Record<string, unknown>;
const obj = (v: unknown): Raw | undefined => (v && typeof v === "object" ? (v as Raw) : undefined);

/** SOL (less what is kept for fees, with any wrapped SOL), USDC, and every other token with decimals and a balance. */
async function readHoldings(wallet: string, rpc: Rpc): Promise<{ usdc: bigint; holdings: Holding[] }> {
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
      WSOL,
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
  const holdings = [...byMint]
    .map(([mint, h]) => ({ mint, decimals: h.decimals, frozen: h.free === 0n, amount: h.free || h.locked }))
    .filter((h) => h.amount > 0n)
    .slice(0, MAX_TOKENS);
  return { usdc, holdings };
}

const shortMint = (mint: string) => `${mint.slice(0, 4)}…${mint.slice(-4)}`;
const ORDER: Record<VerdictKind, number> = { "can-pay": 0, "thin-market": 1, "cant-pay": 2 };

export async function readVerdicts(
  request: { wallet: string; due: bigint; currency: string; locale: string },
  deps: { coingecko: CoinGecko; rpc: Rpc; now?: () => number },
): Promise<VerdictsReport> {
  const now = (deps.now ?? Date.now)();
  const [{ usdc, holdings }, price] = await Promise.all([
    readHoldings(request.wallet, deps.rpc),
    deps.coingecko.usdcPrice(request.currency),
  ]);
  const money = localMoney({ ...request, usdcUsd: price.usd, usdcLocal: price.local });
  const short = shortOf(request.due, usdc);
  const report = {
    wallet: request.wallet,
    due: request.due.toString(),
    usdcHeld: usdc.toString(),
    short: short.toString(),
    gap: money((Number(short) / 1e6) * price.usd),
    currency: request.currency,
    attribution: ATTRIBUTION,
  };
  if (short === 0n) return { ...report, tokens: [] };

  const gapUsd = (Number(short) / 1e6) * price.usd;
  const markets = await deps.coingecko.markets(holdings.map((h) => h.mint));
  const judge = (h: Holding, safety?: Safety | "unread" | "missing") =>
    verdictFor({ ...h, market: markets.get(h.mint), safety, gapUsd, now, money });

  // Safety flags are read only for a token every other rule let through, the most valuable first.
  const first = holdings.map((h) => ({ h, v: judge(h) }));
  const toCheck = first
    .filter(({ h, v }) => v.kind !== "cant-pay" && !isEstablished(h.mint))
    .sort((a, b) => b.v.valueUsd - a.v.valueUsd);
  const flags = new Map<string, Safety | "unread" | "missing">();
  await Promise.all(
    toCheck.map(async ({ h }, i) => {
      if (i >= MAX_SAFETY_READS) return flags.set(h.mint, "unread");
      try {
        flags.set(h.mint, (await deps.coingecko.safety(h.mint)) ?? "missing");
      } catch {
        flags.set(h.mint, "unread");
      }
    }),
  );

  const tokens = first
    .map(({ h, v }) => {
      const final = flags.has(h.mint) ? judge(h, flags.get(h.mint)) : v;
      const quoted = final.kind !== "cant-pay" && final.spend !== undefined && final.costUsd !== undefined;
      return {
        mint: h.mint,
        symbol: markets.get(h.mint)?.symbol || (h.mint === WSOL ? "SOL" : shortMint(h.mint)),
        amount: h.amount.toString(),
        decimals: h.decimals,
        valueUsd: final.valueUsd,
        value: money(final.valueUsd),
        verdict: final.kind,
        reason: final.reason,
        ...(quoted ? { spend: final.spend?.toString(), cost: money(final.costUsd ?? 0) } : {}),
      } satisfies TokenVerdict;
    })
    .sort((a, b) => ORDER[a.verdict] - ORDER[b.verdict] || b.valueUsd - a.valueUsd);
  return { ...report, tokens };
}
