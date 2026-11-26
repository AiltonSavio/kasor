// The words and figures of "How it works", in one place so they are easy to change (round 19, B · Story). Each step is one
// figure with its numbers and a one-line title, with at most one short line under it. The numbers are one example: a $50 pack,
// a Card bought back for $51, $30 borrowed at a 1% fee. Step 6 is the rule of ticket 19: seven days after the Buyback Window
// ends the Card becomes ours.

/** The one figure of a step. */
export type GuideFigure =
  /** A pack turning into one graded Card (the sample Card is marked Example). */
  | { kind: "pack"; price: string; caption: string }
  /** What can be done with the Card: quiet icons with labels, never buttons. */
  | { kind: "choices"; options: { icon: "keep" | "sell" | "borrow"; label: string }[] }
  /** The Buyback Price as a bar, the 75% mark and the part borrowed, with the fee and what is repaid under it. */
  | {
      kind: "borrow";
      price: string;
      upTo: string;
      borrowed: string;
      /** Where the mark sits and how far the bar is filled, as fractions of the price. */
      cap: number;
      fill: number;
      notes: [string, string];
    }
  /** What is paid back, and the Card staying. */
  | { kind: "repay"; amount: string }
  /** The Buyback Price split into the Loan and what is left. */
  | { kind: "split"; price: string; loan: string; rest: string; fraction: number }
  /** A short timeline of three points. */
  | { kind: "timeline"; points: [string, string, string] };

/** `detail`: the full sentence behind the step's (i), for a rule that must be stated whole somewhere the Player can read it. */
export type GuideStep = { title: string; line?: string; detail?: string; figure: GuideFigure };

export const GUIDE_STEPS: GuideStep[] = [
  {
    title: "Rip a pack, get one Card",
    figure: { kind: "pack", price: "$50", caption: "$50 pack → 1 graded Card" },
  },
  {
    title: "Keep it, sell it or borrow",
    figure: {
      kind: "choices",
      options: [
        { icon: "keep", label: "Keep" },
        { icon: "sell", label: "Sell for $51" },
        { icon: "borrow", label: "Borrow" },
      ],
    },
  },
  {
    title: "Borrow up to 75%",
    line: "Of the Buyback Price, and at most $500 a Loan.",
    figure: {
      kind: "borrow",
      price: "$51",
      upTo: "Up to $38.25",
      borrowed: "$30 borrowed",
      cap: 0.75,
      fill: 30 / 51,
      notes: ["Fee 1% · $0.30", "Repay $30.30 by the Deadline"],
    },
  },
  {
    title: "Repay, keep the Card",
    figure: { kind: "repay", amount: "$30.30" },
  },
  {
    title: "Don't repay? It's sold",
    line: "Or do it yourself any time: Give up the Card.",
    figure: { kind: "split", price: "$51", loan: "$30.30", rest: "$20.70", fraction: 30.3 / 51 },
  },
  {
    title: "If it can't be sold back",
    line: "If you have not repaid by then, you receive nothing more.",
    detail:
      "If Collector Crypt does not buy the Card back and you do not repay, then seven days after its buyback window ends (and at least ten days after you borrowed) the Card becomes ours and you receive nothing more.",
    figure: { kind: "timeline", points: ["Window ends", "+7 days", "The Card is ours"] },
  },
];
