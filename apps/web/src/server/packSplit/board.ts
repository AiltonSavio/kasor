import { shortAddress } from "@/lib/accountMenu";
import type { Network } from "@/lib/config";
import type { GameEvidence } from "@/lib/games/board";
import type { SplitSummary } from "@/lib/packSplit/types";

/** A scored Split as the community board takes it: one Card, for the winning Seat's mint. Undefined for any other row. */
function evidenceOf(split: SplitSummary, network: Network, handoverMs: number): GameEvidence | undefined {
  if (!split.outcome || !split.score || !("scored" in split.score)) return undefined;
  const { mint, order, insuredValueCents } = split.score.scored;
  return {
    network,
    kind: "split",
    id: split.address,
    fixture: false,
    invalidated: false,
    unwound: false,
    handoverMs,
    pulls: [
      {
        index: 0,
        mint,
        symbol: shortAddress(mint), // the board shows the token's own symbol where it can read one
        order,
        card: split.outcome.card,
        state: "verified",
        // a Split is scored only when the pull's value and the Vault's signed one agree
        insuredCents: insuredValueCents,
        checkedCents: insuredValueCents,
      },
    ],
  };
}

export type SplitsOnBoardDeps = {
  network: Network;
  outcomes: { all(): SplitSummary[] };
  /** Undefined while this server keeps no board. */
  board: () => { record(game: GameEvidence): void } | undefined;
  /** When a handover landed, in Unix milliseconds; undefined until it is final. */
  landedAt: (signature: string) => Promise<number | undefined>;
  alert: (event: string, detail?: Record<string, unknown>) => void;
};

/**
 * Puts every scored Split on the community board, from the stored outcomes, so a restart between the two loses none. The
 * board keeps a game's first evidence, so putting one again adds nothing.
 */
export function splitsOnBoard({ network, outcomes, board, landedAt, alert }: SplitsOnBoardDeps) {
  const handled = new Set<string>();
  return async function tick() {
    const store = board();
    if (!store) return;
    for (const split of outcomes.all()) {
      if (handled.has(split.address) || !split.score || !("scored" in split.score)) continue;
      const at = await landedAt(split.score.scored.handover);
      const game = at === undefined ? undefined : evidenceOf(split, network, at);
      if (!game) continue;
      handled.add(split.address);
      try {
        store.record(game);
      } catch (error) {
        alert("split-not-on-board", { split: split.address, error: String(error) });
      }
    }
  };
}
