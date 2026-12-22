import { board, finishOf, type GameEvidence } from "@/lib/games/board";
import { type GameResult, gameResult } from "@/lib/games/result";
import type { BattleEnd, Room } from "@/lib/games/rooms";
import { battleTerms } from "../games/battleFixture";
import { fixtureCards, fixtureMints } from "./resultFixture";

const now = Date.parse("2026-12-23T12:00:00Z");
const id = "d".repeat(64);
const mints = Object.keys(fixtureMints);
const players = [
  "Ana11111111111111111111111111111111111111111",
  "Wil11111111111111111111111111111111111111111",
];
const ends: Record<string, { winner: BattleEnd["winner"]; cents: [number, number | null] }> = {
  win: { winner: 0, cents: [3100, 2200] },
  shared: { winner: 0, cents: [3100, 2200] },
  loss: { winner: 1, cents: [2200, 3100] },
  tie: { winner: "tie", cents: [2500, 2500] },
  none: { winner: "none", cents: [3100, null] },
  "win-one": { winner: 0, cents: [3100, 2200] },
  "loss-one": { winner: 1, cents: [2200, 3100] },
  "called-off": { winner: "none", cents: [3100, null] },
};

/** Ana (Seat 0) played for BONK, Wil for WIF. "none": Wil's Pack never opened. */
export function battleResultFixture(state: string): GameResult | undefined {
  if (!Object.hasOwn(ends, state)) return;
  const { winner, cents } = ends[state];
  const cards = state.startsWith("loss") ? fixtureCards.toReversed() : fixtureCards;
  const game: GameEvidence = {
    id,
    kind: "battle",
    fixture: true,
    invalidated: false,
    unwound: state === "called-off",
    network: "devnet",
    handoverMs: now,
    pulls: cents.map((value, index) => ({
      index,
      seat: index ? 1 : 0,
      mint: mints[index],
      symbol: Object.values(fixtureMints)[index],
      order: `order-${index}`,
      card: value === null ? "" : cards[index].address,
      insuredCents: value,
      checkedCents: value,
      state: value === null ? "compensated" : "verified",
    })),
  };
  const room: Room = {
    id,
    kind: "private",
    state: "finished",
    code: battleTerms.packs[0].code,
    mint: mints[0],
    cutoff: now,
    terms: battleTerms,
    seats: players.map((player, i) => ({ player, mint: mints[i] })),
  };
  const finish = finishOf(game);
  if (!finish) return;
  const units = (value: number | null) => (value === null ? null : `${value}0000`);
  // A Card that never arrived: its value still decided the Battle and still counts for its token.
  const missing = state === "win-one" ? 1 : state === "loss-one" ? 0 : undefined;
  const pulls = game.pulls.map((p) => (p.index === missing ? { ...p, state: "compensated" as const } : p));
  return gameResult(room, { ...game, pulls }, finish, {
    delta: board([game], "devnet", now, "fixtures").delta(id, "battle"),
    now,
    wallet: state === "shared" ? undefined : players[0],
    battle: { winner, values: [units(cents[0]), units(cents[1])] },
  });
}
