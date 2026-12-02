import { DECLARED_LIMITS, feeFor, type Limits } from "./borrow";
import { formatOwed, formatUsdc, maxDraw } from "./money";

// The words and figures of "How it works", in one place so they are easy to change (round 31, G1 · Spotlit object). Each step
// is one object under the spotlight with its numbers, a one-line title and at most one short line under it. The numbers are one
// example: a $50 pack, a Card bought back for $51, $30 borrowed; the share, the cap and the fee are the network's Config's
// (declared in lib/config's NETWORKS, then the live Config once read). Step 6 is the rule of ticket 19: seven days after the Buyback Window ends the Card becomes ours.

/** The one figure of a step. */
export type GuideFigure =
  /** A pack (its price in dollars) with the sample Card rising out of it. */
  | { kind: "pack"; price: number; caption: string }
  /** What can be done with the Card: engraved labels under it, never buttons. */
  | { kind: "choices"; options: string[] }
  /** The Card with its Buyback Price seal, and a gauge of that price: the most it can borrow marked, the part borrowed filled. */
  | {
      kind: "borrow";
      price: string;
      upTo: string;
      borrowed: string;
      /** Where the mark sits and how far the gauge is filled, as fractions of the price. */
      cap: number;
      fill: number;
      notes: [string, string];
    }
  /** What is paid back, and the Card staying. */
  | { kind: "repay"; amount: string; caption: string }
  /** The Buyback Price's seal split into the Loan and what is left. */
  | { kind: "split"; price: string; loan: string; rest: string; fraction: number }
  /** A short timeline of three points. */
  | { kind: "timeline"; points: [string, string, string] }
  /** The Yes and No coins, their words engraved on them, a figure under each; a dimmed coin is the side that pays nothing. */
  | { kind: "coins"; yes: GuideCoin; no: GuideCoin; caption?: string }
  /** The Yes coin with the brass check: what was claimed. */
  | { kind: "claim"; amount: string; caption: string }
  /** A pack's pouch with one key per answer around it, the taken ones gold. */
  | { kind: "seats"; price: number; category: string; taken: number; of: number; caption: string }
  /** A Pack Split's question with its answers and their prices, the Player's one marked. */
  | { kind: "answers"; question: string; answers: { label: string; price: string }[]; picked: number }
  /** The sample Card with the true answer on its plaque. */
  | { kind: "won"; caption: string };

/** One coin of a prediction: the word on its face, an optional price under the word and a figure under the coin. */
export type GuideCoin = { face: string; price?: string; under?: string; dim?: boolean };

/** `detail`: the full sentence behind the step's (i), for a rule that must be stated whole somewhere the Player can read it. */
export type GuideStep = { title: string; line?: string; detail?: string; figure: GuideFigure };

const PACK_PRICE = 50;
const BUYBACK = 51_000_000n;
const BORROWED = 30_000_000n;

/** The six steps, their numbers worked out of the Config's share, cap and fee. */
export function guideSteps(
  limits: Pick<Limits, "maxDrawBps" | "feeBps" | "maxLoan"> = DECLARED_LIMITS,
): GuideStep[] {
  const most = maxDraw(BUYBACK, limits.maxDrawBps, limits.maxLoan);
  const borrowed = most < BORROWED ? most : BORROWED;
  const fee = feeFor(borrowed, limits.feeBps);
  const owed = borrowed + fee;
  const price = formatUsdc(BUYBACK);
  return [
    {
      title: "Rip a pack, get one Card",
      figure: { kind: "pack", price: PACK_PRICE, caption: `$${PACK_PRICE} pack → 1 graded Card` },
    },
    {
      title: "Keep it, sell it or borrow",
      figure: { kind: "choices", options: ["Keep", `Sell for ${price}`, "Borrow"] },
    },
    {
      title: `Borrow up to ${limits.maxDrawBps / 100}%`,
      line: `Of the Buyback Price, and at most ${formatUsdc(limits.maxLoan)} a Loan.`,
      figure: {
        kind: "borrow",
        price,
        upTo: `Up to ${formatUsdc(most)}`,
        borrowed: `${formatUsdc(borrowed)} borrowed`,
        cap: Number(most) / Number(BUYBACK),
        fill: Number(borrowed) / Number(BUYBACK),
        notes: [
          `Fee ${limits.feeBps / 100}% · ${formatOwed(fee)}`,
          `Repay ${formatOwed(owed)} by the Deadline`,
        ],
      },
    },
    {
      title: "Repay, keep the Card",
      figure: { kind: "repay", amount: formatOwed(owed), caption: "The Card stays yours" },
    },
    {
      title: "Don't repay? It's sold",
      line: "You can also sell the Card to repay at any time.",
      figure: {
        kind: "split",
        price,
        loan: formatOwed(owed),
        rest: formatUsdc(BUYBACK - owed),
        fraction: Number(owed) / Number(BUYBACK),
      },
    },
    {
      title: "If it can't be sold back",
      line: "If you have not repaid by then, you receive nothing more.",
      detail:
        "If Collector Crypt does not buy the Card back and you do not repay, then seven days after its buyback window ends (and at least ten days after you borrowed) the Card becomes ours and you receive nothing more.",
      figure: { kind: "timeline", points: ["Window ends", "+7 days", "The Card is ours"] },
    },
  ];
}

/** The steps with this network's declared terms; the guide itself follows the live Config (`useLoanLimits`). */
export const GUIDE_STEPS: GuideStep[] = guideSteps();
