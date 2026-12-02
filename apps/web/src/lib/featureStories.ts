import type { GuideStep } from "./guideSteps";
import { formatUsdc } from "./money";
import { FILL_MINUTES } from "./packSplit/view";

// The words and figures of the Predictions and Pack Split stories of "How it works" (ticket 104), in the Borrow story's format:
// one object under the spotlight with its numbers, a one-line title and at most one short line. Each story's numbers are one
// example: a Yes share at 62¢, and a $25 pack split four ways on the grade of its Card. A prediction's figures are per share:
// what a bet buys also depends on the fee and on how far it moves the price, which the bet screen shows before approval.

const YES_CENTS = 62;
const SHARES = 10;

/** Predictions: pick a side, pay its price, $1 a share if right and $0 if wrong, claim once the result is in. */
export function predictionSteps(): GuideStep[] {
  return [
    {
      title: "Pick a side",
      figure: {
        kind: "coins",
        yes: { face: "Yes" },
        no: { face: "No" },
        caption: "Will 300 packs sell today?",
      },
    },
    {
      title: "Pay its price",
      line: `The price is the chance: ${YES_CENTS}¢ is ${YES_CENTS}%.`,
      figure: {
        kind: "coins",
        yes: { face: "Yes", price: `${YES_CENTS}¢` },
        no: { face: "No", price: `${100 - YES_CENTS}¢` },
        caption: `One Yes share costs ${YES_CENTS}¢`,
      },
      detail:
        "A small fee comes out of each bet, and a large bet moves the price as it buys. The bet screen shows what yours pays before you approve it.",
    },
    {
      title: "Right pays $1 a share",
      line: "Wrong pays $0.",
      figure: {
        kind: "coins",
        yes: { face: "Yes", under: "$1 if Yes" },
        no: { face: "No", under: "$0 if No", dim: true },
      },
    },
    {
      title: "Claim your winnings",
      line: "Once the market closes and its result is in.",
      figure: {
        kind: "claim",
        amount: formatUsdc(BigInt(SHARES) * 1_000_000n),
        caption: `claimed for ${SHARES} Yes shares`,
      },
    },
  ];
}

const PACK_PRICE = 25;
const ANSWERS = [
  { label: "PSA 10", price: 9 },
  { label: "PSA 9", price: 7 },
  { label: "PSA 8 or lower", price: 5 },
  { label: "Not PSA", price: 4 },
];
const PICKED = 0;

/** Pack Split: pick an answer, pay your share, bought when every answer is taken, the true answer wins, refunded if not full. */
export function splitSteps(): GuideStep[] {
  const of = ANSWERS.length;
  const seats = { kind: "seats", price: PACK_PRICE, category: "Pokémon", of } as const;
  const mine = ANSWERS[PICKED] ?? { label: "", price: 0 };
  return [
    {
      title: "Pick an answer",
      line: "Each Player holds one answer about the Card inside.",
      figure: { ...seats, taken: 1, caption: `$${PACK_PRICE} pack → ${of} answers` },
    },
    {
      title: "Pay your share",
      line: `Together the answers pay the $${PACK_PRICE}.`,
      detail:
        "Each answer's price follows what the machine's recent pulls were worth for it, in whole cents, with a small minimum. The prices add up to the pack's price.",
      figure: {
        kind: "answers",
        question: "What grade?",
        answers: ANSWERS.map((a) => ({ label: a.label, price: `$${a.price}` })),
        picked: PICKED,
      },
    },
    {
      title: "All taken? It's bought",
      line: "The pack is bought and opened for everyone.",
      figure: { ...seats, taken: of, caption: `${of} of ${of} taken` },
    },
    {
      title: "The true answer wins",
      line: "The Card goes to the Player holding it.",
      figure: { kind: "repay", caption: `${mine.label} · yours` },
    },
    {
      title: "Not full? Money back",
      line: `If an answer is still free after ${FILL_MINUTES} min, everyone is refunded.`,
      figure: { kind: "timeline", points: ["Opened", `${FILL_MINUTES} min`, "Refunded"] },
    },
  ];
}
