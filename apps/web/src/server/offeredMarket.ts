import { PublicKey } from "@solana/web3.js";
import { NETWORK } from "@/lib/config";
import { showsNeverShown } from "@/lib/playerWords";
import { creatorMarket, nowSeconds } from "@/lib/pm/client";
import { eligibleMarket, type Market, qaMarketsOn } from "@/lib/pm/market";
import { builder, marketClient } from "@/lib/pm/settings";

/**
 * A market of the app's, by address: one the list offers (open) or one that has ended (closed). Undefined for anything else:
 * not an address, another creator's market, a market still trading that the list does not offer (a short QA market), or
 * one whose question holds a word a Player never reads. Throws when the chain cannot be read.
 */
export async function offeredMarket(address: string): Promise<{ market: Market; open: boolean } | undefined> {
  let key: PublicKey;
  try {
    key = new PublicKey(address);
  } catch {
    return undefined;
  }
  if (!builder) return undefined;
  const market = await creatorMarket(await marketClient(), key, builder);
  if (!market || showsNeverShown(market.title)) return undefined;
  const now = nowSeconds();
  const open = eligibleMarket(market, builder, now, { qa: qaMarketsOn(NETWORK) });
  if (!open && market.end > now && !market.winner) return undefined;
  return { market, open };
}
