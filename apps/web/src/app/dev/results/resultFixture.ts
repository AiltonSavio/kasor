import { board, type GameEvidence } from "@/lib/games/board";
import type { GameResult } from "@/lib/games/result";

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
  return {
    id,
    code: "eionepiece_25",
    now,
    packs: [
      { code: "eionepiece_25", name: "One Piece Calm Sea", price: "25000000" },
      { code: "eionepiece_50", name: "One Piece Trade Wind", price: "50000000" },
    ],
    seats: [
      { player: ana, mint: bonk },
      { player: wil, mint: other },
    ],
    finish: state === "recovered" ? "recovered" : state === "called-off" ? "unwound" : "delivered",
    pulls: game.pulls.map((p) => ({
      pack: p.index as 0 | 1,
      seat: p.seat,
      ...(p.card ? { card: p.card } : {}),
      cents: p.insuredCents === p.checkedCents ? p.insuredCents : null,
      state: p.state,
    })),
    delta: board([game], "devnet", now, "fixtures").delta(id),
    ...(state === "shared" ? {} : { you: 0 }),
  };
}
