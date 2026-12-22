import type { SlotIndex } from "@kasor/sdk";
import type { BattleEnd } from "@/lib/games/rooms";
import type { RoomView } from "./runner";

/** The program takes a value until this long before a Slot's limit, so a Battle decided last still has an hour to hand over. */
const HANDOVER_SECS = 3_600n;
/** A value sent in the last second may show up later. Until then a missing one does not mean there is no Battle. */
const LANDING_SECS = 60n;

export const valueCutoff = ({ slots }: Pick<RoomView, "slots">) => slots[0].limit - HANDOVER_SECS;

/** Who takes both Slots, from the values the program holds. Nothing while they can still change. */
export function battleWinner(
  room: Pick<RoomView, "state" | "values" | "slots">,
  clock: bigint,
): BattleEnd["winner"] | undefined {
  if (room.state !== "Battle") return;
  const [first, second] = room.values ?? [0n, 0n];
  if (first > 0n && second > 0n) return first === second ? "tie" : first > second ? 0 : 1;
  return clock > valueCutoff(room) + LANDING_SECS ? "none" : undefined;
}
/** The Seat a Slot's Card or price goes to. */
export const battleOwner = (winner: BattleEnd["winner"], slot: SlotIndex): SlotIndex =>
  winner === 0 || winner === 1 ? winner : slot;

export const centsOf = (value: bigint) => Number((value + 5_000n) / 10_000n);
