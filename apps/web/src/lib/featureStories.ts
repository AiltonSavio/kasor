import type { GuideStep } from "./guideSteps";
import { FILL_MINUTES } from "./packSplit/view";

const scene = (name: string, caption: string) =>
  ({ kind: "scene", art: `/guide/stories/${name}.webp`, caption }) as const;

/** How it works' first story: a token's Packs, from finding the token to selling for it or keeping the Card. */
export function tokenSteps(): GuideStep[] {
  return [
    {
      title: "Find your token",
      line: "Its page shows the Packs you can open for it.",
      figure: scene("token-1", "Name, ticker or Solana mint"),
    },
    { title: "Rip one of its Packs", figure: scene("token-2", "$25 Pack → 1 graded Card") },
    {
      title: "Take the token or the Card",
      detail:
        "Selling pays the Card's buyback price in USDC and swaps it for the token. If the swap fails, you keep the USDC.",
      figure: scene("token-3", "Sell for the token, or keep the Card"),
    },
  ];
}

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
