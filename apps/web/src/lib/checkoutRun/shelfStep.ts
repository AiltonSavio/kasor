import type { CheckoutCard, PublicSessionView } from "../checkout/session";
import { UNCONFIRMED } from "../flow";
import { TIMED_OUT } from "./journey";

/**
 * What the token page does with the checkout named in its address: `wait` shows the rip's wait over the page until the
 * Pack opens, `resume` goes to the Card's screen with the checkout.
 */
export type ShelfStep = "stay" | "wait" | "resume" | "drop";

export type ShelfFacts = {
  session: PublicSessionView | undefined;
  /** The server answered that this checkout cannot be read here: it is gone, not slow. */
  refused: boolean;
  /** Another tab of this browser holds the checkout (`undefined` while asking). */
  heldElsewhere: boolean | undefined;
  holdsSecret: boolean;
  wallet: string | undefined;
  /** A rip runs on this page and lands on its own. */
  ripping: boolean;
  /** A Rip was tried, or a wait shown, on this page, whatever came of it. */
  tried: boolean;
};

/**
 * The token page keeps an unpaid checkout it can still pay into, waits in place for a paid one, sends one whose Card is
 * known to that Card's screen, and lets go of one that ended with no Card, is another wallet's, another device's or
 * another tab's.
 */
export function shelfStep(f: ShelfFacts): ShelfStep {
  if (f.refused) return "drop";
  if (f.ripping || f.heldElsewhere === undefined) return "stay";
  if (f.heldElsewhere) return "drop";
  const s = f.session;
  if (!s) return "stay";
  switch (s.state) {
    case "opened":
      // A Rip refused on this page leaves its reservation reading as confirming until it is cancelled.
      if (s.confirming) return f.tried ? "stay" : "wait";
      return !f.holdsSecret || (f.wallet !== undefined && s.wallet !== f.wallet) ? "drop" : "stay";
    case "paid":
      if (s.stuck?.kind === "refunded") return "drop";
      // Once a wait or a Rip here has given up on it, the shelf says it is still opening and stays. A Pack that cannot
      // open now gets no wait: the shelf says why and when its money comes back.
      return f.tried || s.stuck ? "stay" : "wait";
    case "revealed":
      return s.card ? "resume" : "stay";
    case "kept":
    case "sold":
      return s.card ? "resume" : "drop";
    case "abandoned":
      return "drop";
  }
}

/** Where the wait over the token page stands for a paid checkout: still paying or opening, its Card, or ended without one. */
export function openingStep(
  s: PublicSessionView,
):
  | { kind: "stage"; stage: "confirming" | "opening" }
  | { kind: "card"; card: CheckoutCard }
  | { kind: "ended"; message?: string } {
  if (s.card) return { kind: "card", card: s.card };
  switch (s.state) {
    case "opened":
      return s.confirming ? { kind: "stage", stage: "confirming" } : { kind: "ended", message: UNCONFIRMED };
    case "abandoned":
      return { kind: "ended", message: TIMED_OUT };
    case "paid":
      return s.stuck ? { kind: "ended" } : { kind: "stage", stage: "opening" };
    case "revealed":
      return { kind: "stage", stage: "opening" };
    default:
      return { kind: "ended" };
  }
}
