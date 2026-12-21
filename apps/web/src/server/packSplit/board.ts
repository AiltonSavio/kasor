import { shortAddress } from "@/lib/accountMenu";
import type { Network } from "@/lib/config";
import type { GameEvidence } from "@/lib/games/board";
import type { SplitSummary } from "@/lib/packSplit/types";

export type SplitsOnBoardDeps = {
  network: Network;
  outcomes: { all(): SplitSummary[] };
  /** Undefined while this server keeps no Leaderboard record. */
  board: () => { record(game: GameEvidence): void } | undefined;
  /** When a handover landed, in Unix milliseconds; undefined until it is final. */
  landedAt: (signature: string) => Promise<number | undefined>;
  alert: (event: string, detail?: Record<string, unknown>) => void;
};

/**
 * Puts every scored Split on the Leaderboard, from the stored outcomes, so a restart between the two loses none. It
 * keeps a game's first evidence, so putting one again adds nothing.
 */
export function splitsOnBoard({ network, outcomes, board, landedAt, alert }: SplitsOnBoardDeps) {
  const counted = new Set<string>();
  const landed = new Map<string, number>();
  const said = new Set<string>();
  return async function tick() {
    const store = board();
    if (!store) return;
    for (const { address, outcome, score } of outcomes.all()) {
      if (counted.has(address) || !outcome || !score || !("scored" in score)) continue;
      const { mint, order, insuredValueCents, handover } = score.scored;
      try {
        const handoverMs = landed.get(handover) ?? (await landedAt(handover));
        if (handoverMs === undefined) continue;
        landed.set(handover, handoverMs);
        store.record({
          network,
          kind: "split",
          id: address,
          fixture: false,
          invalidated: false,
          unwound: false,
          handoverMs,
          pulls: [
            {
              index: 0,
              mint,
              symbol: shortAddress(mint), // the screen shows the token's own symbol where it can read one
              order,
              card: outcome.card,
              state: "verified",
              // a Split is scored only when the pull's value and the Vault's signed one agree
              insuredCents: insuredValueCents,
              checkedCents: insuredValueCents,
            },
          ],
        });
        counted.add(address);
      } catch (error) {
        const detail = { split: address, error: String(error) };
        const text = JSON.stringify(detail);
        if (!said.has(text)) alert("split-not-on-board", detail);
        said.add(text);
      }
    }
  };
}
