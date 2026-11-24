import type { Side } from "./borrow";
import type { MarketKey } from "./markets";

type Base = { card: string; name: string; imageUrl?: string; value: bigint };
export type PerpRow = Base &
  Spark & {
    kind: "perp";
    market: MarketKey;
    pnl: bigint;
    owed: bigint;
    side: Side;
    leverage: number;
    deadline?: bigint;
  };
export type BetRow = Base &
  Spark & {
    kind: "bet";
    /** Undefined until the bet's marks have been read: no figure is shown, rather than a stale or invented one. */
    pnl: bigint | undefined;
    owed: bigint;
    question: string;
    outcome: "yes" | "no";
    deadline?: bigint;
  };
/** `status` is "Kept" unless the Card is somewhere else the Player started: on a Loan this browser has no trade for, or deposited. */
export type OwnedRow = Base & { kind: "owned"; grade?: string; windowEndsAt?: Date; status?: string };
/** A position's profit and loss at each moment since entry, oldest first, for its sparkline. */
type Spark = { spark?: number[] };
export type YoursRow = PerpRow | BetRow | OwnedRow;

export type Section = { key: "perp" | "bet" | "owned"; title: string; rows: YoursRow[] };
export type Totals = { cards: bigint; owed: bigint; positions: bigint };

const ORDER: { key: Section["key"]; title: string }[] = [
  { key: "perp", title: "On a perp" },
  { key: "bet", title: "On a prediction market" },
  { key: "owned", title: "Owned" },
];

/** The rows grouped as the screen shows them: perp, prediction market, owned; a section with no rows is left out. */
export function buildSections(rows: YoursRow[]): { sections: Section[]; totals: Totals } {
  const sections = ORDER.map(({ key, title }) => ({
    key,
    title,
    rows: rows.filter((r) => r.kind === key),
  })).filter((s) => s.rows.length > 0);
  const totals: Totals = { cards: 0n, owed: 0n, positions: 0n };
  for (const r of rows) {
    totals.cards += r.value;
    if (r.kind !== "owned") {
      totals.owed += r.owed;
      totals.positions += r.pnl ?? 0n;
    }
  }
  return { sections, totals };
}
