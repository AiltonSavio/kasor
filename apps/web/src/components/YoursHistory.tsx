import type { SoldRecord } from "@/lib/history";
import { SoldRow } from "./SoldRow";

/** Sold Cards and their receipts, folded under the shelves: reachable, never the lead. */
export function YoursHistory({ sold }: { sold: readonly SoldRecord[] }) {
  if (sold.length === 0) return null;
  return (
    <details className="yours-history">
      <summary className="yours-history-head">
        Sold history<span className="yours-count">{sold.length}</span>
      </summary>
      <ul className="yours-card stagger">
        {sold.map((r) => (
          <SoldRow key={r.card} row={r} />
        ))}
      </ul>
    </details>
  );
}
