import type { SoldRecord } from "@/lib/history";
import type { ShelfTokens } from "@/lib/yoursShelves";
import { SoldRow } from "./SoldRow";

/** Sold Cards and their receipts, folded under the shelves: reachable, never the lead. */
export function YoursHistory({
  sold,
  tokens = {},
}: {
  sold: readonly SoldRecord[];
  /** The tokens Your Cards has read, for their logos. */
  tokens?: ShelfTokens;
}) {
  if (sold.length === 0) return null;
  return (
    <details className="yours-history">
      <summary className="yours-history-head">
        Sold history<span className="yours-count">{sold.length}</span>
      </summary>
      <ul className="yours-card stagger">
        {sold.map((r) => (
          <SoldRow key={r.card} row={r} tokens={tokens} />
        ))}
      </ul>
    </details>
  );
}
