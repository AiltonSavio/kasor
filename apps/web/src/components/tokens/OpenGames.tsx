"use client";

import { useQuery } from "@tanstack/react-query";
import { NETWORK } from "@/lib/config";
import { gamesOfRead } from "@/lib/data/rooms";
import type { Mode, Room } from "@/lib/games/rooms";
import { resultSeen } from "@/lib/games/seen";
import { resultPath, roomPath } from "@/lib/routes";
import { YoursBanner } from "../YoursBanner";

const oneGame: Record<Mode, string> = { room: "Mystery Pack Room", battle: "Pack Battle" };

function lineOf(room: Room, wallet: string) {
  const { mode } = room.terms;
  const seat = room.seats.findIndex((s) => s.player === wallet);
  if (seat < 0) return;
  const name = `Your ${oneGame[mode]}`;
  if (room.state === "finished")
    return resultSeen(room.id)
      ? undefined
      : {
          text: `${name} has ended.`,
          action: "See the result",
          href: resultPath(room.id, seat, mode),
        };
  return {
    text: room.state === "waiting" ? `${name} is waiting for a Player.` : `${name} is on.`,
    href: roomPath(room.seats[seat].mint, room.code, room.id, mode),
  };
}

/** The games this wallet paid into, each with the way back: a Player may leave a game's screen and lose nothing. */
export function OpenGames({ wallet }: { wallet: string }) {
  return NETWORK === "devnet" ? <Banners wallet={wallet} /> : null;
}
function Banners({ wallet }: { wallet: string }) {
  const { data } = useQuery(gamesOfRead(wallet));
  const lines = (data ?? []).flatMap((room) => {
    const line = lineOf(room, wallet);
    return line ? [{ id: room.id, ...line }] : [];
  });
  if (lines.length === 0) return null;
  return (
    <div className="yours-banners">
      {lines.map(({ id, text, ...way }) => (
        <YoursBanner key={id} {...way}>
          {text}
        </YoursBanner>
      ))}
    </div>
  );
}
