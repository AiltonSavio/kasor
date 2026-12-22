import { randomBytes } from "node:crypto";
import type { SlotIndex } from "@kasor/sdk";
import type { Address } from "@solana/kit";
import { NETWORKS } from "@/lib/config";
import { gameSaleId } from "@/lib/games/saleSecret";
import { WSOL_MINT } from "@/lib/tokenVerdict";
import type { CheckoutPurchase } from "../checkout/session";
import type { CheckoutStore } from "../checkout/store";
import type { FundedRooms, Game } from "./records";

/** A Card the program delivered: its Pack's Slot, the Seat it went to, and when, in Unix milliseconds. */
export type HandedOver = {
  game: Game;
  slot: SlotIndex;
  seat: SlotIndex;
  card: Address;
  /** The Seat's own wallet has it. */
  holds: boolean;
  at: number;
};

const PULL = /^room:([0-9a-f]{64}):([01]):([01]):([1-9A-HJ-NP-Za-km-z]{32,44})$/;
/** A checkout sells into a token. A Seat played for one of these leaves its Card to its own Sell. */
const NOT_SOLD_FOR: readonly string[] = [WSOL_MINT, NETWORKS.mainnet.usdcMint, NETWORKS.devnet.usdcMint];

/**
 * A room's Card is sold through the same checkout as one bought on a token's page. Its checkout is opened when the
 * Card is delivered, already kept, for the wallet that got it and the token of that Seat. The checkout holds the pull
 * by an id that names the room, the Slot, the Seat and the Card, and reads the rest from the room's record.
 */
export function gameSales(records: Pick<FundedRooms, "game" | "store">, store: CheckoutStore) {
  async function open({ game, slot, seat, card, holds, at }: HandedOver) {
    const { player, mint, sale } = game.seats[seat];
    const id = await gameSaleId(game.id, slot);
    if (store.get(id)) return;
    store.openKept(
      {
        id,
        wallet: player,
        // Kept without a token too: the newest pull decides, so an older one must not name its own.
        destination: holds && !NOT_SOLD_FOR.includes(mint) ? mint : null,
        packs: [game.terms.packs[slot].code],
        purchaseId: `room:${game.id}:${slot}:${seat}:${card}`,
        // Without the Player's own, nobody holds a secret with this hash: the wallet signs to get one.
        secretHash: sale ?? randomBytes(32).toString("hex"),
      },
      at,
    );
  }
  /** A room's pull as the checkout reads a Purchase, or nothing for any other id. */
  async function purchaseOf(id: string): Promise<CheckoutPurchase | undefined> {
    const [, room, slotText, seatText, card] = PULL.exec(id) ?? [];
    const game = room ? records.game(room) : undefined;
    if (!game) return;
    const slot = Number(slotText) as SlotIndex;
    const pack = game.terms.packs[slot];
    // The Card is the one the program delivered. The Vault's answer, which can be lost, only gives its name.
    const { receipt } = await records.store.read(game.room, slot);
    const said = receipt?.card === card ? receipt : undefined;
    return {
      wallet: game.seats[Number(seatText)].player,
      packType: pack.code,
      // The Player paid an Entry, not this Pack's price.
      price: null,
      payment: "paid",
      delivered: true,
      signature: null,
      card: { address: card, name: said?.name ?? "Card", imageUrl: said?.image ?? null },
      pulled: {
        ...(said?.rarity ? { rarity: said.rarity } : {}),
        ...(said?.cents === undefined ? {} : { insuredValue: said.cents / 100 }),
      },
    };
  }
  return { open, purchaseOf };
}
/** A Purchase that delivered a Card: when the server saved that, and the slot it landed in. */
type Bought = { id: string; at: number; slot: number | null };
/**
 * The Card's newest pull: the last one a room delivered, unless `bought` landed later. A repair can save a delivery
 * hours after it landed, so the chain is asked when that was. It is asked only for a Card that has both.
 */
export async function newestPull(
  store: CheckoutStore,
  card: string,
  bought: Bought | undefined,
  timeOf: (slot: number) => Promise<number | undefined>,
): Promise<string | undefined> {
  const won = store.newestRoomPull(card);
  if (!won?.purchaseId || !bought) return won?.purchaseId ?? bought?.id;
  const landed = bought.slot === null ? undefined : await timeOf(bought.slot);
  return won.createdAt > (landed ?? bought.at) ? won.purchaseId : bought.id;
}
