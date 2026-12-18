import { ATTRIBUTION } from "@/lib/coingeckoCredit";
import { NETWORK, NETWORKS, type Network } from "@/lib/config";
import { localMoney, shortOf } from "@/lib/localMoney";
import { type HeldToken, type HeldTokens, NO_PRICE_REASON } from "@/lib/tokenPack/held";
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
import { tokenAccess } from "./tokenPack/ownership";

export type Rpc = (method: string, params: unknown[]) => Promise<unknown>;

const USDC = NETWORKS.mainnet.usdcMint;
const TOKEN_PROGRAMS = [
  "TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA",
  "TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb",
];
export const SOL_KEPT_LAMPORTS = 20_000_000n;
const MAX_TOKENS = 90;

export { ATTRIBUTION };

export type TokenVerdict = {
  mint: string;
  symbol: string;
  image?: string;
  amount: string;
  decimals: number;
  valueUsd: number;
  value: string;
  verdict: VerdictKind;
  reason: string;
  spend?: string;
  cost?: string;
  previewCost?: string;
};

export type VerdictsReport = {
  wallet: string;
  due: string;
  usdcHeld: string;
  short: string;
  gap: string;
  dueLocal: string;
  heldLocal: string;
  currency: string;
  tokens: TokenVerdict[];
  notListed: number;
  incomplete: boolean;
  solReserved?: boolean;
  attribution: typeof ATTRIBUTION;
};

type Holding = { mint: string; amount: bigint; decimals: number; frozen: boolean };
type Raw = Record<string, unknown>;
const obj = (v: unknown): Raw | undefined => (v && typeof v === "object" ? (v as Raw) : undefined);

async function readHoldings(
  wallet: string,
  rpc: Rpc,
  creator = false,
  mint?: string,
): Promise<{
  usdc: bigint;
  holdings: Holding[];
  notListed: number;
  incomplete: boolean;
  solReserved?: boolean;
}> {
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
  const value = obj(balance)?.value;
  if (typeof value !== "number" || (!creator && (!Number.isInteger(value) || value < 0)))
    throw new Error("Missing balance");
  const lamports = BigInt(value);
  const byMint = new Map<string, { decimals: number; free: bigint; locked: bigint }>([
    [
      WSOL_MINT,
      {
        decimals: 9,
        free: creator ? lamports : lamports > SOL_KEPT_LAMPORTS ? lamports - SOL_KEPT_LAMPORTS : 0n,
        locked: 0n,
      },
    ],
  ]);
  let incomplete = false;
  for (const list of accounts) {
    const entries = obj(list)?.value;
    if (!Array.isArray(entries)) throw new Error("Missing token accounts");
    for (const entry of entries) {
      const info = obj(obj(obj(obj(obj(entry)?.account)?.data)?.parsed)?.info);
      const tokenAmount = obj(info?.tokenAmount);
      if (typeof info?.mint !== "string" || typeof tokenAmount?.amount !== "string") {
        if (creator) throw new Error("Missing token balance");
        incomplete = true;
        continue;
      }
      let amount: bigint;
      let decimals: number;
      if (creator) {
        amount = BigInt(tokenAmount.amount);
        decimals = Number(tokenAmount.decimals);
        if (!Number.isInteger(decimals) || decimals < 0) throw new Error("Missing token decimals");
      } else {
        const places = tokenAmount.decimals;
        if (
          !info.mint ||
          !/^\d+$/.test(tokenAmount.amount) ||
          typeof places !== "number" ||
          !Number.isInteger(places) ||
          places < 0 ||
          places > 255
        ) {
          incomplete = true;
          continue;
        }
        amount = BigInt(tokenAmount.amount);
        decimals = places;
      }
      if (amount === 0n || (!creator && decimals === 0 && info.mint !== mint)) continue;
      const held = byMint.get(info.mint) ?? { decimals, free: 0n, locked: 0n };
      if (info.state === "frozen") held.locked += amount;
      else held.free += amount;
      byMint.set(info.mint, held);
    }
  }
  const usdc = byMint.get(USDC)?.free ?? 0n;
  if (!creator && mint !== USDC) byMint.delete(USDC);
  const held = [...byMint]
    .map(([mint, h]) => ({
      mint,
      decimals: h.decimals,
      frozen: h.free === 0n,
      amount: creator ? h.free + h.locked : h.free || h.locked,
    }))
    .filter((h) => h.amount > 0n);
  if (creator) return { usdc, holdings: held, notListed: 0, incomplete: false };
  const preferred = held.findIndex((h) => h.mint === mint);
  if (preferred > 0) held.unshift(...held.splice(preferred, 1));
  return {
    usdc,
    holdings: held.slice(0, MAX_TOKENS),
    incomplete,
    notListed: Math.max(0, held.length - MAX_TOKENS),
    solReserved: mint === WSOL_MINT && lamports > 0n && lamports <= SOL_KEPT_LAMPORTS && preferred < 0,
  };
}

const shortMint = (mint: string) => `${mint.slice(0, 4)}…${mint.slice(-4)}`;
const ORDER: Record<VerdictKind, number> = { "can-pay": 0, "thin-market": 1, "cant-pay": 2 };

export async function readVerdicts(
  /** `cover: "whole"`: the token pays everything due, whatever USDC the wallet holds (a Pack Split seat). */
  request: {
    wallet: string;
    due: bigint;
    currency: string;
    locale: string;
    mint?: string;
    cover?: "gap" | "whole";
  },
  deps: { coingecko: CoinGecko; rpc: Rpc; now?: () => number },
): Promise<VerdictsReport> {
  const now = (deps.now ?? Date.now)();
  const [{ usdc, holdings, notListed, incomplete, solReserved }, price] = await Promise.all([
    readHoldings(request.wallet, deps.rpc, false, request.mint),
    deps.coingecko.usdcPrice(request.currency),
  ]);
  const money = localMoney({ ...request, usdcUsd: price.usd, usdcLocal: price.local });
  const short = request.cover === "whole" ? request.due : shortOf(request.due, usdc);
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
    incomplete,
    ...(solReserved ? { solReserved } : {}),
    attribution: ATTRIBUTION,
  };
  if (short === 0n) return { ...report, tokens: [] };

  const markets = await deps.coingecko.markets(holdings.map((h) => h.mint));
  const inputs = holdings.map(
    (h): VerdictInput => ({ ...h, market: markets.get(h.mint), gapUsd, now, money }),
  );

  // A requested holding can be shown even when it cannot be a swap input.
  const excluded = (input: VerdictInput) => input.decimals === 0 || input.mint === USDC;
  const toCheck = inputs
    .filter((input) => !excluded(input) && needsSafetyRead(input))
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
      const v = excluded(input)
        ? {
            kind: "cant-pay" as const,
            reason:
              input.mint === USDC
                ? "There isn't enough USDC in this wallet to pay for the Pack."
                : "This token can't be used to pay for the Pack.",
            valueUsd: input.market
              ? (Number(input.amount) / 10 ** input.decimals) * input.market.priceUsd
              : 0,
          }
        : verdictFor({ ...input, safety: checks.get(input.mint) });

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

export type CreatorHoldings = {
  wallet: string;
  tokens: {
    mint: string;
    name?: string;
    symbol?: string;
    image?: string;
    value?: string;
    valueUsd?: number;
  }[];
  attribution: typeof ATTRIBUTION;
};
export async function readUnfilteredHoldings(
  request: { wallet: string; currency: string; locale: string },
  deps: { rpc: Rpc; coingecko: CoinGecko },
  liquidity = new Map<string, number>(),
): Promise<CreatorHoldings> {
  const { holdings } = await readHoldings(request.wallet, deps.rpc, true);
  const report: CreatorHoldings = { wallet: request.wallet, tokens: [], attribution: ATTRIBUTION };
  if (!holdings.length) return report;
  const [price, markets] = await Promise.all([
    deps.coingecko.usdcPrice(request.currency),
    deps.coingecko.markets(holdings.map((h) => h.mint)),
  ]);
  const money = localMoney({ ...request, usdcUsd: price.usd, usdcLocal: price.local });
  for (const { mint, amount, decimals } of holdings) {
    const market = markets.get(mint);
    liquidity.set(mint, market?.reserveUsd ?? 0);
    const unit = mint === USDC ? price.usd : market?.priceUsd;
    const valueUsd = unit && unit > 0 ? (Number(amount) / 10 ** decimals) * unit : undefined;
    report.tokens.push({
      mint,
      name: market?.name ?? (mint === USDC ? "USD Coin" : mint === WSOL_MINT ? "Solana" : undefined),
      symbol: market?.symbol ?? (mint === USDC ? "USDC" : mint === WSOL_MINT ? "SOL" : undefined),
      image: market?.image,
      ...(valueUsd !== undefined && { valueUsd, value: money(valueUsd) }),
    });
  }
  report.tokens.sort((a, b) => (b.valueUsd ?? -1) - (a.valueUsd ?? -1));
  return report;
}

export async function readCreatorHoldings(
  request: { wallet: string; currency: string; locale: string },
  deps: { rpc: Rpc; coingecko: CoinGecko; network?: Network },
): Promise<CreatorHoldings> {
  const liquidity = new Map<string, number>();
  const report = await readUnfilteredHoldings(request, deps, liquidity);
  const sorted = report.tokens.sort((a, b) => (liquidity.get(b.mint) ?? 0) - (liquidity.get(a.mint) ?? 0));
  const tokens: CreatorHoldings["tokens"] = [];
  for (let i = 0; i < sorted.length && tokens.length < 3; i += 4) {
    const batch = sorted.slice(i, i + 4);
    const allowed = await Promise.all(
      batch.map(
        async (t) =>
          (await tokenAccess(deps.network ?? NETWORK, deps.rpc, request.wallet, t.mint, { entry: true }))
            .allowed,
      ),
    );
    tokens.push(...batch.filter((_, i) => allowed[i]));
  }
  return { ...report, tokens: tokens.slice(0, 3) };
}

/** The most held tokens one My tokens read prices: ten CoinGecko requests. */
const MAX_HELD = 300;

/**
 * The tokens a wallet holds, for My tokens: each one's name, what the holding is worth and whether Packs open on it.
 * USDC pays for every Pack and SOL is not accepted, so neither is a row; a token with no decimals is a collectible.
 * A wallet can hold hundreds of dust tokens and the valuable one may be read last, so the first `MAX_HELD` are priced,
 * far more than a payment reads; `notRead` counts the rest.
 */
export async function readHeldTokens(
  request: { wallet: string; currency: string; locale: string },
  deps: { rpc: Rpc; coingecko: CoinGecko },
): Promise<HeldTokens> {
  const held = (await readHoldings(request.wallet, deps.rpc, true)).holdings.filter(
    (h) => h.decimals > 0 && h.mint !== USDC && h.mint !== WSOL_MINT,
  );
  const holdings = held.slice(0, MAX_HELD);
  const report = { wallet: request.wallet, notRead: held.length - holdings.length, attribution: ATTRIBUTION };
  if (!holdings.length) return { ...report, tokens: [] };
  const [price, markets] = await Promise.all([
    deps.coingecko.usdcPrice(request.currency),
    deps.coingecko.markets(holdings.map((h) => h.mint)),
  ]);
  const money = localMoney({ ...request, usdcUsd: price.usd, usdcLocal: price.local });
  const tokens = holdings.map(({ mint, amount, decimals }): HeldToken => {
    const market = markets.get(mint);
    const symbol = market?.symbol || shortMint(mint);
    const names = {
      chain: "Solana",
      mint,
      name: market?.name || symbol,
      symbol,
      ...(market?.image ? { image: market.image } : {}),
      liquidityUsd: market?.reserveUsd ?? 0,
      listed: market?.listed ?? false,
    };
    if (!market || !(market.priceUsd > 0)) return { ...names, supported: false, reason: NO_PRICE_REASON };
    const valueUsd = (Number(amount) / 10 ** decimals) * market.priceUsd;
    return { ...names, supported: true, valueUsd, value: money(valueUsd) };
  });
  return { ...report, tokens };
}
