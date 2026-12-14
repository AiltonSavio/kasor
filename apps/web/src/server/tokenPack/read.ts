// What the token screens read: a token by its mint, tokens by name or ticker, and the Packs a Player could open for a
// token, each judged by `packEligibility`.

import { isAddress } from "@solana/kit";
import { shortAddress } from "@/lib/accountMenu";
import { ATTRIBUTION } from "@/lib/coingeckoCredit";
import type { Network } from "@/lib/config";
import type {
  FindReport,
  FoundToken,
  PackEligibility,
  TokenIdentity,
  TokenNames,
  TokenPacksReport,
} from "@/lib/tokenPack/token";
import { swapsOn } from "@/lib/tokenSwap";
import { isEstablished, type SafetyCheck, WSOL_MINT } from "@/lib/tokenVerdict";
import type { Catalogue } from "../catalogueStore";
import { type CoinGecko, CoinGeckoUnavailable, type Listing } from "../coingecko";
import { stockIsCurrent } from "../packSplit/pricing";
import type { StockSource } from "../stockSource";
import {
  packEligibility,
  packPrice,
  packProblem,
  type RouteReach,
  saleSizes,
  type TokenFacts,
  tokenProblem,
  USDC_MINT,
} from "./eligibility";

export type TokenPackDeps = {
  coingecko: CoinGecko;
  routes: (mint: string, sizes: readonly bigint[], prices: readonly bigint[]) => Promise<RouteReach>;
  catalogue: () => Promise<Catalogue | undefined>;
  /** The Packs' stock readings, and where to ask for one to be read again. */
  stock: () => Promise<StockSource>;
  network: Network;
  now?: () => number;
};

const MIN_WORDS = 2;

/** CoinGecko's network ids, as a Player names them. */
const CHAINS: Record<string, string> = {
  solana: "Solana",
  eth: "Ethereum",
  bsc: "BNB Chain",
  base: "Base",
  arbitrum: "Arbitrum",
  polygon_pos: "Polygon",
  avax: "Avalanche",
  optimism: "Optimism",
  ton: "TON",
  tron: "TRON",
  sui: "Sui",
};
const chainName = (network: string) => CHAINS[network] ?? network;

/** A Solana token CoinGecko prices, or undefined when it lists no market at that address. */
export async function readIdentity(
  mint: string,
  deps: Pick<TokenPackDeps, "coingecko">,
): Promise<TokenIdentity | undefined> {
  return (await readFacts(mint, deps))?.identity;
}

/** A token's name and ticker as its page shows them: its short mint when CoinGecko gives no ticker. */
export function tokenNames(mint: string, listing: Listing): TokenNames {
  const symbol = listing.symbol || (mint === WSOL_MINT ? "SOL" : shortAddress(mint));
  return { mint, name: listing.name || symbol, symbol, ...(listing.image ? { image: listing.image } : {}) };
}

export async function readFacts(mint: string, deps: Pick<TokenPackDeps, "coingecko">) {
  const read = await deps.coingecko.market(mint);
  if (!read) return undefined;
  const { market, readAt } = read;
  if (market.decimals === undefined) throw new CoinGeckoUnavailable();
  const identity: TokenIdentity = {
    network: "mainnet",
    ...tokenNames(mint, market),
    decimals: market.decimals,
  };
  return { identity, market, readAt };
}

export async function findTokens(query: string, deps: Pick<TokenPackDeps, "coingecko">): Promise<FindReport> {
  const words = query.trim();
  const report = (tokens: FoundToken[], note?: string): FindReport => ({
    query: words,
    tokens,
    ...(note ? { note } : {}),
    attribution: ATTRIBUTION,
  });
  if (isAddress(words)) {
    const facts = await readFacts(words, deps);
    if (!facts)
      return report(
        [],
        "CoinGecko lists no Solana token at this address. Check you copied the token's mint, not a wallet or a pool.",
      );
    const { identity, market } = facts;
    return report([
      {
        chain: chainName("solana"),
        mint: identity.mint,
        name: identity.name,
        symbol: identity.symbol,
        ...(identity.image ? { image: identity.image } : {}),
        liquidityUsd: market.reserveUsd,
        listed: market.listed ?? false,
        supported: true,
      },
    ]);
  }
  if (words.length < MIN_WORDS) return report([], "Type at least two letters, or paste a mint.");
  const found = await deps.coingecko.search(words);
  const tokens = found
    .map((t): FoundToken => {
      const supported = t.network === "solana";
      return {
        chain: chainName(t.network),
        mint: t.address,
        name: t.name,
        symbol: t.symbol,
        ...(t.image ? { image: t.image } : {}),
        liquidityUsd: t.liquidityUsd,
        listed: t.listed,
        supported,
        ...(supported
          ? {}
          : { reason: `This ${t.symbol} is on ${chainName(t.network)}. Kasor sends Solana tokens only.` }),
      };
    })
    .sort(
      (a, b) =>
        Number(b.supported) - Number(a.supported) ||
        Number(b.listed) - Number(a.listed) ||
        b.liquidityUsd - a.liquidityUsd,
    );
  return report(tokens, tokens.length === 0 ? `CoinGecko finds no token named "${words}".` : undefined);
}

async function safetyOf(mint: string, coingecko: CoinGecko): Promise<SafetyCheck | undefined> {
  if (mint === USDC_MINT || isEstablished(mint)) return undefined;
  try {
    return (await coingecko.safety(mint)) ?? "missing";
  } catch {
    return "unread";
  }
}

/** Every Pack judged for the token, or undefined when CoinGecko lists no market for the mint. */
export async function readTokenPacks(
  mint: string,
  deps: TokenPackDeps,
): Promise<TokenPacksReport | undefined> {
  return (await readTokenPackSnapshot(mint, deps))?.report;
}

/** Keep the underlying catalogue and stock on the server so a comparison uses the same terms as its eligibility check. */
export async function readTokenPackSnapshot(mint: string, deps: TokenPackDeps) {
  const now = deps.now ?? Date.now;
  const [facts, usdc, list, stock] = await Promise.all([
    readFacts(mint, deps),
    deps.coingecko.usdcMarket(),
    deps.catalogue(),
    deps.stock(),
  ]);
  if (!facts) return undefined;
  const { identity, market, readAt } = facts;
  const token: TokenFacts = {
    ...identity,
    market: {
      priceUsd: market.priceUsd,
      reserveUsd: market.reserveUsd,
      ...(market.volume24hUsd === undefined ? {} : { volume24hUsd: market.volume24hUsd }),
      readAt: Math.min(readAt, usdc.readAt),
    },
    safety: await safetyOf(mint, deps.coingecko),
  };
  const packs = list?.packs ?? [];
  const problemAt = (at: number) => tokenProblem(token, at, list?.at);
  const needsRoutes = !problemAt(now()) && mint !== USDC_MINT;
  const candidates = needsRoutes ? packs.filter((pack) => !packProblem(pack, stock.stock(pack.code))) : [];
  const reach: RouteReach = candidates.length
    ? await deps.routes(mint, candidates.flatMap(saleSizes), candidates.map(packPrice))
    : { kind: "checked", at: readAt, upTo: 0n, quotes: [] };
  for (const pack of packs) {
    const reading = stock.stock(pack.code);
    if (!reading || !stockIsCurrent(pack, reading)) stock.stale(pack.code);
  }
  const judgedAt = now();
  const problem = problemAt(judgedAt);
  const report: TokenPacksReport = {
    token: identity,
    priceUsd: market.priceUsd,
    checkedAt: Math.min(
      token.market.readAt,
      list?.at ?? judgedAt,
      reach.kind === "checked" ? reach.at : judgedAt,
    ),
    ...(problem ? { problem } : {}),
    swapsLive: swapsOn(deps.network),
    ...(reach.kind === "checked" && reach.incomplete ? { checkingRoutes: true } : {}),
    packs: packs.map((pack) => ({
      code: pack.code,
      name: pack.name,
      franchise: { id: pack.category.id, label: pack.category.label },
      price: pack.price,
      eligibility: packEligibility({
        token,
        catalogueAt: list?.at,
        pack,
        stock: stock.stock(pack.code),
        reach,
        usdcUsd: usdc.usd,
        now: judgedAt,
      }),
    })),
    attribution: ATTRIBUTION,
  };
  return { report, packs, stock, reach };
}

/** One Pack's verdict for a token, as a purchase asks it before it reserves the Pack. */
export async function judgeTokenPack(
  mint: string,
  code: string,
  deps: TokenPackDeps,
): Promise<PackEligibility> {
  const report = await readTokenPacks(mint, deps);
  if (!report) return { state: "unavailable", reason: "CoinGecko lists no Solana token at this address." };
  return (
    report.packs.find((p) => p.code === code)?.eligibility ?? {
      state: "unavailable",
      reason: "This Pack is not on sale now.",
    }
  );
}

/** The Packs that can be opened for the token now, Available or Limited, from one report. */
export async function openPackCodes(mint: string, deps: TokenPackDeps, saleUsdc?: bigint): Promise<string[]> {
  const snapshot = await readTokenPackSnapshot(mint, deps);
  if (!snapshot) return [];
  // A Limited Pack may still be on sale when the wallet's proceeds exceed current liquidity.
  const { report, reach } = snapshot;
  if (saleUsdc !== undefined && (reach.kind !== "checked" || reach.upTo < saleUsdc)) return [];
  return report.packs.filter((p) => p.eligibility.state !== "unavailable").map((p) => p.code);
}

/** Whether any Pack can be opened for the token now, Available or Limited. */
export async function anyOpen(mint: string, deps: TokenPackDeps): Promise<boolean> {
  return (await openPackCodes(mint, deps)).length > 0;
}
