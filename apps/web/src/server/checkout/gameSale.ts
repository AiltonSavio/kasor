import { randomBytes } from "node:crypto";
import { NETWORKS } from "@/lib/config";
import { WSOL_MINT } from "@/lib/tokenVerdict";
import type { CheckoutStore } from "./store";

/** A checkout sells into a token. A Card played for with one of these is left to its own Sell. */
const NOT_SOLD_FOR: readonly string[] = [WSOL_MINT, NETWORKS.mainnet.usdcMint, NETWORKS.devnet.usdcMint];

/** Opens the checkout a game's Card is sold through, already kept, once (ADR 0031). `at`: when the Card was handed over. */
export function openGameSale(
  store: CheckoutStore,
  sale: {
    id: string;
    wallet: string;
    /** The token the Card was played for. */
    mint: string | undefined;
    /** The wallet has the Card. */
    holds: boolean;
    packs: string[];
    /** The pull's id, which starts with its game and ends with its Card. */
    pull: string;
    secretHash?: string | undefined;
  },
  at: number,
) {
  const { id, wallet, mint, holds, packs, pull, secretHash } = sale;
  if (store.get(id)) return;
  store.openKept(
    {
      id,
      wallet,
      // Kept without a token too: the newest pull decides, so an older one must not name its own.
      destination: mint && holds && !NOT_SOLD_FOR.includes(mint) ? mint : null,
      packs,
      purchaseId: pull,
      // Without the Player's own, nobody holds a secret with this hash: the wallet signs to get one.
      secretHash: secretHash ?? randomBytes(32).toString("hex"),
    },
    at,
  );
}

/** A Purchase that delivered a Card: when the server saved that, and the slot it landed in. */
type Bought = { id: string; at: number; slot: number | null };
/**
 * The Card's newest pull: the last one a game handed over, unless `bought` landed later. A repair can save a delivery
 * hours after it landed, so the chain is asked when that was. It is asked only for a Card that has both.
 */
export async function newestPull(
  store: CheckoutStore,
  card: string,
  bought: Bought | undefined,
  timeOf: (slot: number) => Promise<number | undefined>,
): Promise<string | undefined> {
  const won = store.newestGamePull(card);
  if (!won?.purchaseId || !bought) return won?.purchaseId ?? bought?.id;
  const landed = bought.slot === null ? undefined : await timeOf(bought.slot);
  return won.createdAt > (landed ?? bought.at) ? won.purchaseId : bought.id;
}
