import { getBase58Decoder } from "@solana/kit";
import type { GameEvidence } from "@/lib/games/board";

export const bonk = "DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263";
export const wif = "EKpQGSJtjMFqKZ9KQanSqYXRcF8fBopzLHYxdM65zcjm";
export const monday = Date.parse("2026-12-21T00:00:00Z");
export function room(id = "a"): GameEvidence {
  return {
    network: "devnet",
    kind: "mystery",
    id,
    fixture: false,
    invalidated: false,
    unwound: false,
    handoverMs: monday,
    pulls: [bonk, wif].map((mint, index) => ({
      index,
      mint,
      symbol: index ? "WIF" : "BONK",
      order: id + index,
      card: getBase58Decoder().decode(new TextEncoder().encode((id + index).padEnd(32, "."))),
      state: "verified",
      insuredCents: index ? 4600 : 1800,
      checkedCents: index ? 4600 : 1800,
    })),
  };
}
/** One Split's Card, for the winning Seat's mint. Its id may match a room's: the two are different games. */
export function split(id = "a"): GameEvidence {
  const [pull] = room(`s${id}`).pulls;
  return {
    ...room(id),
    kind: "split",
    pulls: [{ ...pull, insuredCents: 3500, checkedCents: 3500 }],
  };
}
