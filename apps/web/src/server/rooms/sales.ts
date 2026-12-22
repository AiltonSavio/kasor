import type { SlotIndex } from "@kasor/sdk";
import type { Address } from "@solana/kit";
import { gameSaleId } from "@/lib/games/saleSecret";
import { openGameSale } from "../checkout/gameSale";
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

/**
 * A room's Card is sold through the same checkout as one bought on a token's page. Its checkout is opened when the
 * Card is delivered, already kept, for the wallet that got it and the token of that Seat. The checkout holds the pull
 * by an id that names the room, the Slot, the Seat and the Card, and reads the rest from the room's record.
 */
export function gameSales(records: Pick<FundedRooms, "game" | "store">, store: CheckoutStore) {
  async function open({ game, slot, seat, card, holds, at }: HandedOver) {
    const { player, mint, sale } = game.seats[seat];
    const id = await gameSaleId(game.id, slot);
    openGameSale(
      store,
      {
        id,
        wallet: player,
        mint,
        holds,
        packs: [game.terms.packs[slot].code],
        pull: `room:${game.id}:${slot}:${seat}:${card}`,
        secretHash: sale,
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
