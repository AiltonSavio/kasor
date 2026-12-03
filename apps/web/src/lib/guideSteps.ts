import { drawFee, largestDraw } from "@kasor/sdk";
import { DECLARED_LIMITS, type Limits } from "./borrow";
import { formatOwed, formatUsdc } from "./money";

export type GuideFigure =
  | { kind: "pack"; price: number; caption: string }
  | { kind: "choices"; options: string[] }
  | {
      kind: "borrow";
      price: string;
      upTo: string;
      borrowed: string;
      cap: number;
      fill: number;
      notes: [string, string];
    }
  | { kind: "repay"; amount: string; caption: string }
  | { kind: "split"; price: string; loan: string; rest: string; fraction: number }
  | { kind: "timeline"; points: [string, string, string] }
  | { kind: "scene"; art: string; caption: string };

export type GuideStep = { title: string; line?: string; detail?: string; figure: GuideFigure };

const PACK_PRICE = 50;
const BUYBACK = 51_000_000n;
const BORROWED = 30_000_000n;

export function guideSteps(
  limits: Pick<Limits, "maxDrawBps" | "feeBps" | "maxLoan"> = DECLARED_LIMITS,
): GuideStep[] {
  const most = largestDraw({ price: BUYBACK, limits }).max;
  const borrowed = most < BORROWED ? most : BORROWED;
  const fee = drawFee(borrowed, limits.feeBps);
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

export const GUIDE_STEPS: GuideStep[] = guideSteps();
