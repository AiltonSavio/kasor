import type { Side } from "./borrow";
import type { MarketKey } from "./markets";
import { owedToTheCent } from "./money";
import type { OutcomeTone } from "./predict/outcome";

export type RowOutcome = { label: string; tone: OutcomeTone };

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
    /** Undefined while it is being read (`reading`) or when nothing reads it. */
    pnl: bigint | undefined;
    reading: boolean;
    over?: boolean;
    owed: bigint;
    question: string;
    outcome: RowOutcome;
    deadline?: bigint;
    practiceResult?: boolean;
  };
export type LooseBetRow = Base & {
  kind: "loose-bet";
  loanNumber: bigint;
  question: string;
  outcome: RowOutcome;
  pnl: bigint | undefined;
  reading: boolean;
  status: string;
  over: boolean;
};
export type OwnedRow = Base & {
  kind: "owned";
  grade?: string;
  borrowable?: boolean;
  unpriced?: boolean;
  windowEndsAt?: Date;
  status?: string;
  /** A drawn Loan with no trade or bet on it, such as one that paid for another pack: what it asks back, and by when. */
  owed?: bigint;
  deadline?: bigint;
};
type Spark = { spark?: number[] };
export type YoursRow = PerpRow | BetRow | LooseBetRow | OwnedRow;

export const OWNED_SORTS = [
  { key: "newest", label: "Newest first" },
  { key: "value", label: "Value, high to low" },
  { key: "time-left", label: "Time left to sell back" },
] as const;
export type OwnedSort = (typeof OWNED_SORTS)[number]["key"];

/** Every Buyback Window is the same length from the pull, so the latest window end is the newest pull. */
export function sortOwned(rows: readonly OwnedRow[], by: OwnedSort): OwnedRow[] {
  const ends = (r: OwnedRow) => r.windowEndsAt?.getTime();
  const windowFirst = (a: OwnedRow, b: OwnedRow, order: (x: number, y: number) => number) => {
    const x = ends(a);
    const y = ends(b);
    if (x === undefined || y === undefined) return x === y ? 0 : x === undefined ? 1 : -1;
    return order(x, y);
  };
  return [...rows].sort((a, b) =>
    by === "value"
      ? b.value === a.value
        ? 0
        : b.value > a.value
          ? 1
          : -1
      : by === "newest"
        ? windowFirst(a, b, (x, y) => y - x)
        : windowFirst(a, b, (x, y) => x - y),
  );
}

export type Section = { key: YoursRow["kind"]; title: string; rows: YoursRow[] };
export type Totals = { cards: bigint; owed: bigint; positions: bigint };

const ORDER: { key: Section["key"]; title: string }[] = [
  { key: "perp", title: "On a perp" },
  { key: "bet", title: "On a prediction market" },
  { key: "loose-bet", title: "Bets from closed Loans" },
  { key: "owned", title: "Owned" },
];

export function buildSections(rows: YoursRow[]): { sections: Section[]; totals: Totals } {
  const sections = ORDER.map(({ key, title }) => ({
    key,
    title,
    rows: rows.filter((r) => r.kind === key),
  })).filter((s) => s.rows.length > 0);
  const totals: Totals = { cards: 0n, owed: 0n, positions: 0n };
  for (const r of rows) {
    totals.cards += r.value;
    if (r.kind === "loose-bet") {
      if (!r.over) totals.positions += r.pnl ?? 0n;
    } else if (r.kind === "owned") {
      if (r.owed !== undefined) totals.owed += owedToTheCent(r.owed);
    } else {
      totals.owed += owedToTheCent(r.owed);
      if (!(r.kind === "bet" && r.practiceResult)) totals.positions += r.pnl ?? 0n;
    }
  }
  return { sections, totals };
}
