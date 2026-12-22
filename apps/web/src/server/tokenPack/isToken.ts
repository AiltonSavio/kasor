import { CoinGeckoNoPrice } from "../coingecko";
import { readIdentity } from "./read";
import { tokenCoinGecko } from "./runtime";

/** Whether an address is a token's. Throws when it cannot be told now. */
export async function isTokenMint(mint: string) {
  const coingecko = tokenCoinGecko();
  if (!coingecko) throw new Error("Token identity unavailable");
  try {
    return Boolean(await readIdentity(mint, { coingecko }));
  } catch (error) {
    // Representation needs a listed token. Only the Packs set the entry price.
    if (error instanceof CoinGeckoNoPrice) return true;
    throw error;
  }
}
