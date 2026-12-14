import type { JourneyScreen } from "./tokenJourney";

/** What a Card's screen offers for the token checkout it was bought through, as data: the screen draws it. */
export type CardChoices =
  /** The Card's own screen: the checkout is not this Card's, unpaid, failed, or a USDC checkout's kept Card. */
  | { kind: "own" }
  /** The checkout is still read or its Pack still opening: the choices show, none can be taken yet. */
  | { kind: "waiting" }
  /**
   * Keep, Sell for USDC or Sell for the token; `canDecide` once this device holds the secret and the Card is proved held.
   * `kept`: she already kept it, so only the two Sells are offered.
   */
  | { kind: "choose"; canDecide: boolean; kept?: true }
  | { kind: "selling" }
  /** The sale is final: the screen shows the Card sold, with the swap's sheet over it while it has one. */
  | { kind: "sold"; sheet?: "swap" | "swapping" | "swapped" };

/** What the Card `card`'s screen offers for the checkout `journey` describes. */
export function cardChoices(journey: JourneyScreen, card: string): CardChoices {
  switch (journey.kind) {
    case "loading":
    case "opening":
    case "confirming":
      return { kind: "waiting" };
    case "pay":
    case "failed":
      return { kind: "own" };
  }
  if (journey.card.address !== card) return { kind: "own" };
  switch (journey.kind) {
    case "kept":
      return journey.sell
        ? { kind: "choose", canDecide: journey.sell.canDecide, kept: true }
        : { kind: "own" };
    case "reveal":
      return { kind: "choose", canDecide: journey.canDecide };
    case "selling":
      return { kind: "selling" };
    case "swap":
      return journey.canDecide && !journey.usdcKept ? { kind: "sold", sheet: "swap" } : { kind: "sold" };
    case "swapping":
      return { kind: "sold", sheet: "swapping" };
    case "done":
      // Devnet's sale after Sell for the token pays USDC: the sold Card says so, with no sheet over it.
      return journey.ending === "swapped" ? { kind: "sold", sheet: "swapped" } : { kind: "sold" };
  }
}
