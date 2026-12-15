// What the token screens read: a token by its mint, tokens by name or ticker, and the Packs on sale. The Packs are the
// same for every token, and a Rip reads none of this: whether a sale can be swapped into a token is asked when a Card
// is sold, at that sale's size.

import { isAddress } from "@solana/kit";
import { shortAddress } from "@/lib/accountMenu";
import { ATTRIBUTION } from "@/lib/coingeckoCredit";
import { NETWORKS, type Network } from "@/lib/config";
import type {
  FindReport,
  FoundToken,
  TokenIdentity,
  TokenNames,
  TokenPacksReport,
} from "@/lib/tokenPack/token";
import { swapsOn } from "@/lib/tokenSwap";
import { creatorPowers, WSOL_MINT } from "@/lib/tokenVerdict";
import type { Catalogue } from "../catalogueStore";
import { type CoinGecko, CoinGeckoUnavailable, type Listing } from "../coingecko";

export type TokenPackDeps = {
  coingecko: CoinGecko;
  catalogue: () => Promise<Catalogue | undefined>;
  network: Network;
};

const USDC_MINT = NETWORKS.mainnet.usdcMint;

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

/** What the token's creator can still do to it (`creatorPowers`); a failed read of its checks says nothing. */
async function creatorNotice(
  mint: string,
  symbol: string,
  coingecko: CoinGecko,
): Promise<string | undefined> {
  if (mint === USDC_MINT) return undefined;
  const safety = await coingecko.safety(mint).catch(() => undefined);
  return creatorPowers(mint, symbol, safety);
}

/**
 * The token CoinGecko lists at the mint, its price and the Packs on sale; undefined when it lists no market there.
 * The Packs are the same for every token. `creatorCan` is said beside a Card's sale and stops nothing.
 */
export async function readTokenPacks(
  mint: string,
  deps: TokenPackDeps,
): Promise<TokenPacksReport | undefined> {
  const [facts, list] = await Promise.all([readFacts(mint, deps), deps.catalogue()]);
  if (!facts) return undefined;
  const creatorCan = await creatorNotice(mint, facts.identity.symbol, deps.coingecko);
  return {
    token: facts.identity,
    priceUsd: facts.market.priceUsd,
    checkedAt: facts.readAt,
    ...(creatorCan ? { creatorCan } : {}),
    swapsLive: swapsOn(deps.network),
    packs: (list?.packs ?? []).map((pack) => ({
      code: pack.code,
      name: pack.name,
      franchise: { id: pack.category.id, label: pack.category.label },
      price: pack.price,
    })),
    attribution: ATTRIBUTION,
  };
}
