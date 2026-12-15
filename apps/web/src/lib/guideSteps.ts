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

/** The torn Pack of a figure: the $25 Pouch's green or the $50 Pouch's gold, the two prices the guide rips. */
export const tornPackArt = (price: number) => `/guide/pack-torn-${price === 25 ? 25 : 50}.webp`;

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
        "If the vault does not buy the Card back and you do not repay, then seven days after its buyback window ends (and at least ten days after you borrowed) the Card becomes ours and you receive nothing more.",
      figure: { kind: "timeline", points: ["Window ends", "+7 days", "The Card is ours"] },
    },
  ];
}

/** Rip on its own: the pack, then what the Card can do without a Loan. */
export function ripSteps(): GuideStep[] {
  const [rip] = guideSteps();
  return [
    ...(rip ? [rip] : []),
    {
      title: "Keep it or sell it back",
      figure: { kind: "choices", options: ["Keep", `Sell for ${formatUsdc(BUYBACK)}`] },
    },
  ];
}

const RIP_AGAIN_PACK = 25_000_000n;

/** Rip again, walked through with Borrow's $51 Card and a $25 pack. */
export function ripAgainSteps(
  limits: Pick<Limits, "maxDrawBps" | "feeBps" | "maxLoan"> = DECLARED_LIMITS,
): GuideStep[] {
  const most = largestDraw({ price: BUYBACK, limits }).max;
  const borrowed = most < RIP_AGAIN_PACK ? most : RIP_AGAIN_PACK;
  const fee = drawFee(borrowed, limits.feeBps);
  const owed = borrowed + fee;
  const pack = formatUsdc(RIP_AGAIN_PACK);
  return [
    {
      title: "Borrow, then rip again",
      line: "The Loan pays for the pack. Your Card stays with us until you repay.",
      figure: {
        kind: "pack",
        price: Number(RIP_AGAIN_PACK) / 1_000_000,
        caption: `Your Card pays for a ${pack} pack`,
      },
    },
    {
      title: "Borrow the pack's price",
      line: "If your Card covers less, your wallet adds the rest.",
      figure: {
        kind: "borrow",
        price: formatUsdc(BUYBACK),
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
      title: "The new Card is yours",
      line: "It comes with no Loan on it.",
      figure: { kind: "choices", options: ["Keep", "Sell", "Borrow"] },
    },
    {
      title: "Repay, keep your Card",
      line: "Don't repay, and it is sold to repay the Loan, as with any Loan.",
      figure: { kind: "repay", amount: formatOwed(owed), caption: "The new Card stays yours either way" },
    },
  ];
}

export const GUIDE_STEPS: GuideStep[] = guideSteps();
