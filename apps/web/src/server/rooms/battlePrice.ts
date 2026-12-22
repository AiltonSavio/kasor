import type { FundedRoom, SlotIndex } from "@kasor/sdk";
import type { Address } from "@solana/kit";
import { battleLate, valueCutoff } from "@/lib/games/battle";
import type { CardQuote } from "@/lib/games/roomCards";
import type { RoomRunnerDeps } from "./runner";

type Vault = RoomRunnerDeps["vault"];
export type BattlePriceDeps = {
  /** Unix seconds. */
  now(): bigint;
  room(at: Address): Promise<Pick<FundedRoom, "mode" | "state" | "values" | "slots"> | undefined>;
  openPack(memo: string): Promise<{ card: Address } | undefined>;
  location(card: Address): Promise<{ owner: Address } | undefined>;
  cardQuote: Vault["cardQuote"];
};
export type BattlePriceAnswer =
  | { quote: Omit<CardQuote, "price"> & { price: string } }
  /** The Vault has no signed price yet: ask again. */
  | { waiting: true }
  /** Not a Battle that still needs this Slot's value. */
  | { error: "NotWaiting" };

/**
 * Opens one Slot's Pack and answers with the Vault's signed price for its Card. It keeps nothing and signs nothing: the
 * Vault answers no browser directly, so this passes its answer on. It asks the Vault only for a Battle that still waits
 * for this value, and only once it is late: until then nobody is told a Card before both values are in.
 */
export async function battlePrice(
  at: Address,
  index: SlotIndex,
  { now, room, openPack, location, cardQuote }: BattlePriceDeps,
): Promise<BattlePriceAnswer> {
  const battle = await room(at);
  const waiting =
    battle?.mode === "battle" &&
    battle.state === "Battle" &&
    battle.values[index] === 0n &&
    battleLate(battle, now()) &&
    now() <= valueCutoff(battle);
  if (!waiting) return { error: "NotWaiting" };
  const memo = battle.slots[index].memo.split(":")[0];
  try {
    const receipt = await openPack(memo);
    const holder = receipt && (await location(receipt.card))?.owner;
    const quote = holder && (await cardQuote({ card: receipt.card, holder, memo }));
    return quote ? { quote: { ...quote, price: String(quote.price) } } : { waiting: true };
  } catch (error) {
    console.warn("no price for a Battle yet", at, index, String(error));
    return { waiting: true };
  }
}
