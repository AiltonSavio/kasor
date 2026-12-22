import { randomBytes } from "node:crypto";
import { NETWORK } from "@/lib/config";
import { finishOf } from "@/lib/games/board";
import { boardStore } from "../board";
import { catalogueToSellFrom } from "../packCatalogue";
import { isTokenMint } from "../tokenPack/isToken";
import { PACK_BATTLES_OPEN } from "./gate";
import { openMatching } from "./matching";
import { openFundedRooms } from "./records";

const now = Date.now;
/** How old the prices a room is reserved at may be. */
const PRICES_FOR_MS = 60_000;
// Each route's bundle has its own copy of this module; the process has one set of rooms.
const key = Symbol.for("kasor.rooms");
const slot = globalThis as unknown as {
  [key]?: { file: string; matches: ReturnType<typeof openMatching> };
};

let kept: { file: string; records: ReturnType<typeof openFundedRooms> } | undefined;
/** What this server keeps of its funded rooms, or nothing where they are not set up. */
export function fundedRecords() {
  const file = process.env.FUNDED_ROOMS_DB_FILE;
  if (NETWORK !== "devnet" || !file) return;
  if (kept?.file === file) return kept.records;
  const records = openFundedRooms({ file, network: NETWORK, now });
  kept?.records.close();
  kept = { file, records };
  return records;
}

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
    funded: (id) => fundedRecords()?.bound(id) ?? false,
    returned(id) {
      const records = fundedRecords();
      return !!records?.started(id) && !records.bound(id);
    },
    battles: () => PACK_BATTLES_OPEN && !fundedRecords()?.memoMismatch(),
    finish(id) {
      const game = boardStore()?.room(id);
      return game && finishOf(game);
    },
    identity: isTokenMint,
    catalog: async () => {
      const list = await catalogueToSellFrom(PRICES_FOR_MS);
      if (!list || now() - list.at >= PRICES_FOR_MS) throw new Error("Pack list unavailable");
      return list.packs;
    },
  });
  slot[key]?.matches.close();
  slot[key] = { file, matches };
  return matches;
}
