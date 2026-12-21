import { board, finishOf, type GameEvidence } from "@/lib/games/board";
import { type GameResult, gameResult } from "@/lib/games/result";
import type { Room } from "@/lib/games/rooms";

const bonk = "DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263";
const wif = "EKpQGSJtjMFqKZ9KQanSqYXRcF8fBopzLHYxdM65zcjm";
const now = Date.parse("2026-12-23T12:00:00Z");
const id = "b".repeat(64);
const ana = "Ana11111111111111111111111111111111111111111";
const wil = "Wil11111111111111111111111111111111111111111";
export const fixtureCards = [
  {
    address: "2zMMhcVQEXDtdE6vsFS7S7D5oUodfJHE8vd1gnBouauv",
    fullName: "2023 #109 Monkey D. Luffy PSA 10 One Piece Illustration Box Vol. 3",
    image: "/dev/games/one-piece-1.webp",
  },
  {
    address: "7GCihgDB8fe6KNjn2MYtkzZcRjQy3t9GHdC8uHYmW2hr",
    fullName: "2025 #OP13-120 Sabo PSA 10 One Piece",
    image: "/dev/games/one-piece-2.webp",
  },
];
export const fixtureMints = { [bonk]: "BONK", [wif]: "WIF" };
const states = ["you", "shared", "same", "value-pending", "recovered", "called-off"];

/** Ana played for BONK and got the $50 Pack. Wil played for WIF, or for BONK too in "same". */
export function resultFixture(state: string): GameResult | undefined {
  if (!states.includes(state)) return;
  const other = state === "same" ? bonk : wif;
  const game: GameEvidence = {
    id,
    kind: "mystery",
    fixture: true,
    invalidated: false,
    unwound: false,
    network: "devnet",
    handoverMs: now,
    pulls: [other, bonk].map((mint, index) => ({
      index,
      seat: index ? 0 : 1,
      mint,
      symbol: mint === bonk ? "BONK" : "WIF",
      order: `order-${index}`,
      card: fixtureCards[index].address,
      insuredCents: index ? 4600 : 1800,
      checkedCents: index ? 4600 : 1800,
      state: "verified",
    })),
  };
  if (state === "value-pending") game.pulls[1].checkedCents = null;
  if (state === "called-off") game.unwound = true;
  if (state === "recovered") {
    game.pulls[1].state = "compensated";
    game.pulls[1].card = "";
  }
  const packs: Room["terms"]["packs"] = [
    { code: "eionepiece_25", name: "One Piece Calm Sea", price: "25000000" },
    { code: "eionepiece_50", name: "One Piece Trade Wind", price: "50000000" },
  ];
  const room: Room = {
    id,
    kind: "private",
    state: "finished",
    code: packs[0].code,
    mint: bonk,
    cutoff: now,
    terms: { network: "devnet", version: 1, mode: "room", packs, entry: "37500000", hash: "a".repeat(64) },
    seats: [
      { player: ana, mint: bonk },
      { player: wil, mint: other },
    ],
  };
  const finish = finishOf(game);
  if (!finish) return;
  const delta = board([game], "devnet", now, "fixtures").delta(id);
  return gameResult(room, game, finish, { delta, now, wallet: state === "shared" ? undefined : ana });
}
