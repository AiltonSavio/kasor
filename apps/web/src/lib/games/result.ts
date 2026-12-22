import type { Delta, Finish, GameEvidence } from "./board";
import type { BattleEnd, Room, RoomError, RoomPack, Seat, Terms } from "./rooms";

type Index = 0 | 1;
export type Pull = {
  pack: Index;
  /** Absent until it is known which Seat this Pack went to. */
  seat?: Index;
  card?: string;
  /** Verified insured value, or null while it is not. */
  cents: number | null;
  state: GameEvidence["pulls"][number]["state"];
};
/** A finished room as anyone with its link may see it. */
export type GameResult = {
  id: string;
  code: string;
  mode: Terms["mode"];
  packs: [RoomPack, RoomPack];
  seats: Seat[];
  /** `unwound`: the room was called off and both entries went back. */
  finish: NonNullable<Finish>["state"] | "unwound";
  pulls: Pull[];
  battle?: BattleEnd;
  delta?: Delta;
  now: number;
  /** The Seat of the wallet that asked. */
  you?: Index;
};
export type ResultAnswer = { result?: GameResult; error?: RoomError };

export function gameResult(
  room: Room,
  game: GameEvidence,
  finish: NonNullable<Finish>,
  { delta, now, wallet, battle }: { delta?: Delta; now: number; wallet?: string; battle?: BattleEnd },
): GameResult {
  const { seats } = room;
  const mixed = seats.length === 2 && seats[0].mint !== seats[1].mint;
  function seatOf({ seat, mint }: GameEvidence["pulls"][number]) {
    if (seat !== undefined) return seats[seat]?.mint === mint ? seat : undefined;
    const index = mixed ? seats.findIndex((s) => s.mint === mint) : -1;
    return index < 0 ? undefined : (index as Index);
  }
  const you = seats.findIndex((s) => s.player === wallet);
  return {
    id: room.id,
    code: room.code,
    mode: room.terms.mode,
    packs: room.terms.packs,
    seats,
    finish: finish.state === "recovered" && game.unwound ? "unwound" : finish.state,
    pulls: game.pulls.map((p) => {
      const seat = seatOf(p);
      return {
        pack: p.index as Index,
        ...(seat === undefined ? {} : { seat }),
        ...(p.card ? { card: p.card } : {}),
        cents: p.insuredCents === p.checkedCents ? p.insuredCents : null,
        state: p.state,
      };
    }),
    ...(battle ? { battle } : {}),
    delta,
    now,
    ...(you < 0 ? {} : { you: you as Index }),
  };
}
