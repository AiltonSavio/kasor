import { PublicKey } from "@solana/web3.js";
import { NETWORK } from "@/lib/config";
import { showsNeverShown } from "@/lib/playerWords";
import { creatorMarket, nowSeconds } from "@/lib/pm/client";
import { eligibleMarket, type Market, qaMarketsOn } from "@/lib/pm/market";
import { builder, marketClient } from "@/lib/pm/settings";

export async function offeredMarket(address: string): Promise<{ market: Market; open: boolean } | undefined> {
  if (NETWORK === "mainnet" || !builder) return undefined;
  let key: PublicKey;
  try {
    key = new PublicKey(address);
  } catch {
    return undefined;
  }
  const market = await creatorMarket(await marketClient(), key, builder);
  if (!market || showsNeverShown(market.title)) return undefined;
  const now = nowSeconds();
  const open = eligibleMarket(market, builder, now, { qa: qaMarketsOn(NETWORK) });
  if (!open && market.end > now && !market.winner) return undefined;
  return { market, open };
}
