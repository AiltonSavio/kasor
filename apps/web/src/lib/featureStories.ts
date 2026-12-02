import type { GuideStep } from "./guideSteps";
import { FILL_MINUTES } from "./packSplit/view";

// The words of the Predictions and Pack Split stories of "How it works" (ticket 104). Each story looks as its accepted cover does
// (ticket 96: C1 for Predictions, C4 for Pack Split): one scene per step, drawn by Astra from that cover without its text, with
// a bold caption and the serif title under it, nothing more (a rule to state whole is the caption's (i)). Step 1 is the cover
// itself, with its own words. A prediction's figures are per
// share: what a bet buys also depends on the fee and on how far it moves the price, which the bet screen shows before approval.

const scene = (name: string, caption: string) =>
  ({ kind: "scene", art: `/guide/stories/${name}.webp`, caption }) as const;

/** Predictions: pick a side, pay its price, the right side pays $1 a share, claim once the result is in. */
export function predictionSteps(): GuideStep[] {
  return [
    { title: "Pick a side", figure: scene("predictions-1", "Yes pays $1 · No pays $0") },
    {
      title: "Pay its price",
      detail:
        "The price is the chance the market gives it: 62¢ is 62%. A small fee comes out of each bet, and a large bet moves the price as it buys. The bet screen shows what yours pays before you approve it.",
      figure: scene("predictions-2", "Yes 62¢ · No 38¢ a share"),
    },
    { title: "The right side pays", figure: scene("predictions-3", "10 Yes shares pay $10 if Yes") },
    {
      title: "Claim your winnings",
      detail: "Once the market closes and its result is in, claim on the bet's own screen.",
      figure: scene("predictions-4", "$10 for 10 Yes shares"),
    },
  ];
}

/** Pack Split: one pack split into seats, pick an answer, bought when every seat is taken, the true answer wins, refunded if not. */
export function splitSteps(): GuideStep[] {
  return [
    { title: "Split a pack, one Card", figure: scene("split-1", "$25 pack → 4 seats") },
    {
      title: "Pick an answer",
      detail:
        "Each seat is one answer about the Card inside. Each answer's price follows what the machine's recent pulls were worth for it, in whole cents, with a small minimum. The prices add up to the pack's price.",
      figure: scene("split-2", "PSA 10 · $9 of the $25"),
    },
    { title: "All taken? It's bought", figure: scene("split-3", "4 of 4 seats taken") },
    {
      title: "The true answer wins",
      detail: "The Card goes to the Player holding the answer that turns out true.",
      figure: scene("split-4", "PSA 10 · the Card is yours"),
    },
    {
      title: "Not full? Money back",
      figure: scene("split-5", `Refunded if not full in ${FILL_MINUTES} min`),
    },
  ];
}
