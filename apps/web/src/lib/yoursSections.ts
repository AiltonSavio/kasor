import type { Side } from "./borrow";
import type { MarketKey } from "./markets";
import { owedToTheCent } from "./money";
import type { OutcomeTone } from "./predict/outcome";

/** The outcome the Player chose, in their own words ("Down", "UC Davis Aggies", "Yes 56,000"), and the tone of its tag. */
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
    /** Undefined until the bet's marks have been read: no figure is shown, rather than a stale or invented one. */
    pnl: bigint | undefined;
    over?: boolean;
    owed: bigint;
    question: string;
    outcome: RowOutcome;
    deadline?: bigint;
    /** A practice bet that has won or lost: its figure is a result nothing was paid for, not a position. */
    practiceResult?: boolean;
  };
/**
 * A bet whose Loan is closed (repaid, or the Card sold): it has a row of its own until it is over, and the row opens the bet's
 * own screen. `value` is zero: the Card is counted where the Card is, or not at all once sold.
 */
export type LooseBetRow = Base & {
  kind: "loose-bet";
  loanNumber: bigint;
  question: string;
  outcome: RowOutcome;
  /** Undefined until the bet has been read. */
  pnl: bigint | undefined;
  /** "Open", "Awaiting result", "Won", "Lost"; for a Prediction position "View position", "Claimed", "Lost", "No winning tokens left". */
  status: string;
  /** Nothing more will happen to it; its figure is a result, no longer a position. */
  over: boolean;
};
/** `status` is "Kept" unless the Card is somewhere else the Player started: on a Loan this browser has no trade for, or deposited. */
export type OwnedRow = Base & { kind: "owned"; grade?: string; windowEndsAt?: Date; status?: string };
/** A position's profit and loss at each moment since entry, oldest first, for its sparkline. */
type Spark = { spark?: number[] };
export type YoursRow = PerpRow | BetRow | LooseBetRow | OwnedRow;

export type Section = { key: YoursRow["kind"]; title: string; rows: YoursRow[] };
export type Totals = { cards: bigint; owed: bigint; positions: bigint };

const ORDER: { key: Section["key"]; title: string }[] = [
  { key: "perp", title: "On a perp" },
  { key: "bet", title: "On a prediction market" },
  { key: "loose-bet", title: "Bets from closed Loans" },
  { key: "owned", title: "Owned" },
];

/**
 * The rows grouped as the screen shows them: perp, prediction market, bets whose Loan has closed, owned; a section with no rows
 * is left out. Positions is the profit or loss of everything still running, a bet without a Loan included.
 */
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
    } else if (r.kind !== "owned") {
      // each row shows its debt rounded up to the cent, so the total is the sum of what the rows show
      totals.owed += owedToTheCent(r.owed);
      if (!(r.kind === "bet" && r.practiceResult)) totals.positions += r.pnl ?? 0n;
    }
  }
  return { sections, totals };
}
