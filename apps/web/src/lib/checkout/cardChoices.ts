import type { SellFor } from "./sellFor";
import type { JourneyScreen } from "./tokenJourney";

/** What a Card's screen opened with a token checkout in its address offers, as data: the screen draws it. */
export type CardChoices =
  /** The Card's own screen: the checkout is not this Card's, unpaid, failed or kept. */
  | { kind: "own" }
  /** The checkout is still read or its Pack still opening: the choices show, none can be taken yet. */
  | { kind: "waiting" }
  /** Keep, Sell for USDC or Sell for the token; `canDecide` once this device holds the secret and the Card is proved held. */
  | { kind: "choose"; canDecide: boolean }
  | { kind: "selling" }
  /**
   * The sale is final: the screen shows the Card sold, with the swap's sheet over it while it has one. "devnet-sale":
   * devnet sold it for USDC after Sell for the token, and the sheet says what mainnet would have delivered.
   */
  | { kind: "sold"; sheet?: "swap" | "swapping" | "swapped" | "devnet-sale" };

/** What the Card `card`'s screen offers for the checkout `journey` describes; `chosen` is the Sell this device pressed. */
export function cardChoices(journey: JourneyScreen, card: string, chosen?: SellFor): CardChoices {
  switch (journey.kind) {
    case "loading":
    case "opening":
    case "confirming":
      return { kind: "waiting" };
    case "pay":
    case "failed":
    case "kept":
      return { kind: "own" };
  }
  if (journey.card.address !== card) return { kind: "own" };
  switch (journey.kind) {
    case "reveal":
      return { kind: "choose", canDecide: journey.canDecide };
    case "selling":
      return { kind: "selling" };
    case "swap":
      return journey.canDecide && !journey.usdcKept ? { kind: "sold", sheet: "swap" } : { kind: "sold" };
    case "swapping":
      return { kind: "sold", sheet: "swapping" };
    case "done":
      if (journey.ending === "swapped") return { kind: "sold", sheet: "swapped" };
      return journey.ending === "no-swaps-here" && chosen === "token"
        ? { kind: "sold", sheet: "devnet-sale" }
        : { kind: "sold" };
  }
}
