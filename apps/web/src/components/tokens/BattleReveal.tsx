"use client";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import type { BattleEnd, Play, Room } from "@/lib/games/rooms";
import { resultPath } from "@/lib/routes";
import { Button } from "../Button";
import { BattleLights, BattleOutcome, type Identities, playSides } from "./Battle";
import { carryOver, faceOffStanding, type Standing } from "./battleCarry";
import { RoomOpening } from "./RoomOpening";

type Index = 0 | 1;
/** How long both Cards stand face to face, once both Packs have burst, before the winner is named. */
const FACE_OFF_MS = 3800;
/** The winner is named by now even if a Pack never opens on this screen. */
const LONGEST_MS = 15_000;

/** The reveal in the room: both Cards at once, then the winner. A Player who comes back sees the outcome at once. */
export function BattleReveal({
  room,
  play,
  end,
  seat,
  identities,
  instant,
  hold,
}: {
  room: Room;
  play: Play;
  end: BattleEnd;
  seat: Index;
  identities?: Identities;
  instant: boolean;
  /** Dev screens only: stay on the face-off. */
  hold?: boolean;
}) {
  const sides = playSides(room, play, end, seat);
  const { winner } = end;
  const [called, setCalled] = useState(instant && !hold);
  const facing = winner !== "none" && !called;
  const [open, setOpen] = useState(false);
  const root = useRef<HTMLDivElement>(null);
  /** Where the Cards stood when the winner was named, for a Player who saw them there. */
  const stood = useRef<Standing>(undefined);
  useEffect(() => {
    if (!facing || hold) return;
    const timer = setTimeout(
      () => {
        stood.current = open && root.current ? faceOffStanding(root.current) : undefined;
        setCalled(true);
      },
      open ? FACE_OFF_MS : LONGEST_MS,
    );
    return () => clearTimeout(timer);
  }, [facing, hold, open]);
  useLayoutEffect(() => {
    const from = stood.current;
    if (facing || !from || !root.current) return;
    return carryOver(
      root.current,
      from,
      winner === 0 || winner === 1 ? (winner === seat ? 1 : 0) : undefined,
    );
  }, [facing, winner, seat]);
  if (facing)
    // The value decides, wherever the Card is: what was paid in its place comes with the outcome.
    return (
      <div className="battle-reveal" ref={root}>
        <RoomOpening
          together
          title="Buyback Price"
          light={<BattleLights near={sides[0].mint} far={sides[1].mint} identities={identities} />}
          still={instant}
          onOpen={() => setOpen(true)}
          sides={[
            { ...sides[0], back: undefined },
            { ...sides[1], back: undefined },
          ]}
          packs={[room.terms.packs[seat], room.terms.packs[seat ? 0 : 1]]}
          identities={identities}
        />
      </div>
    );
  const won = play.packs.filter((_, i) => (winner === 0 || winner === 1 ? winner : i) === seat);
  const where = won.every(
    ({ state }) => state !== "unpaid" && state !== "paid" && state !== "opened" && state !== "held",
  )
    ? "In your wallet"
    : won.some(({ state }) => state === "held") && play.stage === "finished"
      ? "Kasor holds it for you until your wallet can take it"
      : winner === "none" && !sides[0].card
        ? "Waiting for your Card"
        : "On the way to your wallet";
  return (
    <div className="battle-reveal" data-carried={!!stood.current || undefined} ref={root}>
      <BattleOutcome winner={winner} sides={sides} pack={room.terms.packs[0]} identities={identities}>
        {won.length > 0 && <p>{where}</p>}
        {play.stage === "finished" && (
          <Button variant="primary" href={resultPath(room.id, seat, "battle")}>
            See the result
          </Button>
        )}
      </BattleOutcome>
    </div>
  );
}
