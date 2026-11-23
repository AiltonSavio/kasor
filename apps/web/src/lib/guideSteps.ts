// The words of the first-time guide, in one place so they are easy to change. The numbers are Ana's walk-through from
// the spec: a $50 pack, a PSA 10 Eevee that Collector Crypt buys back for $51, a $30 draw with a $0.30 fee. Step 6 is the
// forfeiture rule of ticket 19: seven days after the Buyback Window ends, or ten days after the Draw, whichever is later.

/** What each step shows beside its line: a number, or one of the app's own pieces. */
export type GuideFigure =
  | { kind: "number"; big: string; caption: string }
  | { kind: "choices"; options: string[] }
  | { kind: "owed"; owed: string; of: string; fraction: number; chip: string }
  | { kind: "date"; big: string; caption: string };

export type GuideStep = { heading: string; line: string; figure: GuideFigure };

export const GUIDE_STEPS: GuideStep[] = [
  {
    heading: "Rip a pack, get one Card",
    line: "Every pack gives you one collectible card. Ana rips a $50 pack and pulls a PSA 10 Eevee.",
    figure: { kind: "number", big: "$50", caption: "one pack, one Card" },
  },
  {
    heading: "Then you choose",
    line: "Keep the Card, sell it back to Collector Crypt for $51, or borrow against it and trade.",
    figure: { kind: "choices", options: ["Keep", "Sell for $51", "Borrow and trade"] },
  },
  {
    heading: "If you borrow",
    line: "Ana draws $30 of the $51, the most being 75%. The fee is 1%, $0.30, so she owes $30.30 by the Deadline.",
    figure: { kind: "owed", owed: "$30.30", of: "$51", fraction: 30.3 / 51, chip: "Deadline" },
  },
  {
    heading: "If you win, repay and keep it",
    line: "She closes the trade ahead, pays back $30.30, and the same Eevee returns to her wallet.",
    figure: { kind: "number", big: "$30.30", caption: "repaid, the Card comes back" },
  },
  {
    heading: "If you lose or walk away",
    line: 'Before the Deadline the Card is sold to Collector Crypt for $51 and Ana receives what is left after the debt: $20.70. She can do this herself at any time with "Give up the Card".',
    figure: { kind: "number", big: "$20.70", caption: "what is left after $30.30" },
  },
  {
    heading: "If Collector Crypt does not buy it",
    line: "If Collector Crypt does not buy the Card back and you do not repay, then seven days after its buyback window ends (and at least ten days after you borrowed) the Card becomes ours and you receive nothing more.",
    figure: { kind: "date", big: "7 days", caption: "after the buyback window ends" },
  },
];
