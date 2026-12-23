// @vitest-environment happy-dom
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, expect, it } from "vitest";
import { roomFixture } from "@/app/dev/games/roomFixture";
import { OpenGames } from "@/components/tokens/OpenGames";
import { newDataClient } from "@/lib/data/client";
import { gamesOfRead } from "@/lib/data/rooms";
import type { Room } from "@/lib/games/rooms";
import { noteResultSeen } from "@/lib/games/seen";
import { withData } from "./helpers/dataRoot";

const fixture = roomFixture("play-assigning");
if (!fixture?.result.room || !fixture.wallet) throw new Error("fixture");
const { wallet } = fixture;
const room = fixture.result.room;
const battle = { ...room.terms, mode: "battle" as const };
function draw(rooms: Room[]) {
  const client = newDataClient();
  client.setQueryData(gamesOfRead(wallet).queryKey, rooms);
  const page = document.createElement("div");
  page.innerHTML = renderToStaticMarkup(withData(<OpenGames wallet={wallet} />, client));
  return [...page.querySelectorAll(".yours-banner")].map((b) => ({
    words: b.querySelector("p")?.textContent,
    link: b.querySelector("a")?.textContent,
    href: b.querySelector("a")?.getAttribute("href"),
  }));
}
beforeEach(() => localStorage.clear());

it("leads a Player who left back into each game still on", () => {
  const seat = room.seats.find((s) => s.player === wallet);
  const back = `/tokens/${seat?.mint}/games/room?pack=${room.code}&id=`;
  expect(
    draw([
      { ...room, id: "a", state: "waiting" },
      { ...room, id: "b", state: "reserved", terms: battle },
    ]),
  ).toEqual([
    { words: "Your Mystery Pack Room is waiting for a Player.", link: "Continue", href: `${back}a` },
    { words: "Your Pack Battle is on.", link: "Continue", href: `${back}b&mode=battle` },
  ]);
});
it("tells of a game that ended while its Player was away, until they have seen its result", () => {
  const over: Room = { ...room, id: "c", state: "finished", mine: undefined, terms: battle };
  expect(draw([over])).toEqual([
    {
      words: "Your Pack Battle has ended.",
      link: "See the result",
      href: "/games/results/c?seat=0&mode=battle",
    },
  ]);
  noteResultSeen("c");
  expect(draw([over])).toEqual([]);
});
it("tells of the last game that ended alone, however many were played elsewhere", () => {
  const over = (id: string): Room => ({ ...room, id, state: "finished", mine: undefined });
  expect(draw([over("new"), over("old")])).toHaveLength(1);
  noteResultSeen("new");
  expect(draw([over("new"), over("old")])).toEqual([]);
});
it("tells a Player nobody joined that their Entry is back", () => {
  expect(draw([{ ...room, id: "d", state: "expired", mine: undefined }])).toMatchObject([
    {
      words: "Nobody joined your Mystery Pack Room. Your Entry is back in your wallet.",
      link: "See the room",
    },
  ]);
});
