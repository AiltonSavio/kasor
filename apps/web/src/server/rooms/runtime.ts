import { randomBytes } from "node:crypto";
import { NETWORK } from "@/lib/config";
import { finishOf } from "@/lib/games/board";
import { boardStore } from "../board";
import { CoinGeckoNoPrice } from "../coingecko";
import { catalogueToSellFrom } from "../packCatalogue";
import { readIdentity } from "../tokenPack/read";
import { tokenCoinGecko } from "../tokenPack/runtime";
import { openMatching } from "./matching";

const now = Date.now;
// Each route's bundle has its own copy of this module; the process has one set of rooms.
const key = Symbol.for("kasor.rooms");
const slot = globalThis as unknown as {
  [key]?: { file: string; matches: ReturnType<typeof openMatching> };
};

/** This server's rooms, or nothing where they are not open. */
export function roomMatching() {
  const file = process.env.ROOMS_DB_FILE;
  if (NETWORK !== "devnet" || !file) return;
  if (slot[key]?.file === file) return slot[key].matches;
  const matches = openMatching({
    file,
    network: NETWORK,
    now,
    randomBytes,
    finish(id) {
      const game = boardStore()?.evidence(id, "mystery");
      return game && finishOf(game);
    },
    identity: async (mint) => {
      const coingecko = tokenCoinGecko();
      if (!coingecko) throw new Error("Token identity unavailable");
      try {
        return Boolean(await readIdentity(mint, { coingecko }));
      } catch (error) {
        // Representation needs a listed token. Only the Packs set the entry price.
        if (error instanceof CoinGeckoNoPrice) return true;
        throw error;
      }
    },
    catalog: async () => {
      const list = await catalogueToSellFrom();
      if (!list || now() - list.at >= 60000) throw new Error("Pack list unavailable");
      return list.packs;
    },
  });
  slot[key]?.matches.close();
  slot[key] = { file, matches };
  return matches;
}
