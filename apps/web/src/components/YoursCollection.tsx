"use client";

import type { ReactNode } from "react";
import type { SoldRecord } from "@/lib/history";
import type { Run } from "@/lib/yoursRuns";
import type { YoursRow } from "@/lib/yoursSections";
import { collectionLayout, type ShelfTokens } from "@/lib/yoursShelves";
import { collectionTotals } from "@/lib/yoursTotals";
import { YoursHistory } from "./YoursHistory";
import { YoursList } from "./YoursList";
import { YoursReturn } from "./YoursReturn";
import { YoursShelves } from "./YoursShelves";
import { YoursTotals } from "./YoursTotals";
import "./yoursCollection.css";

type Props = {
  rows: YoursRow[];
  /**
   * The token each Card was bought for, by Card; a Card bought with USDC alone is not in it. Undefined while it is not
   * known.
   */
  origins: ReadonlyMap<string, string> | undefined;
  tokens: ShelfTokens;
  now: bigint;
  runs?: Run[];
  sold?: readonly SoldRecord[];
  /** The unfinished Purchases' banners, under the totals. */
  banners?: ReactNode;
  wallet?: string;
  fromLastVisit?: boolean;
};

/**
 * Carla's Cards as a collection: what they are worth and per token, her unfinished Purchases, then a shelf of kept
 * Cards per token. A Card with a Loan, a trade or a bet, and a run, keep their own sections above the shelves.
 */
export function YoursCollection({
  rows,
  origins,
  tokens,
  now,
  runs = [],
  sold = [],
  banners,
  wallet,
  fromLastVisit,
}: Props) {
  const { shelves, lent } = collectionLayout(rows, origins, runs, now);
  return (
    <>
      <YoursTotals
        totals={collectionTotals({ rows, shelves })}
        tokens={tokens}
        positionsReading={rows.some(
          (r) => (r.kind === "bet" || r.kind === "loose-bet") && r.pnl === undefined && !r.over,
        )}
      />
      {banners}
      <div className="content-in" data-last-visit={fromLastVisit || undefined}>
        <YoursReturn key={wallet} wallet={wallet}>
          {lent.length > 0 && <YoursList rows={lent} now={now} runs={runs} />}
          <YoursShelves shelves={shelves} tokens={tokens} now={now} />
        </YoursReturn>
      </div>
      <YoursHistory sold={sold} tokens={tokens} />
    </>
  );
}
