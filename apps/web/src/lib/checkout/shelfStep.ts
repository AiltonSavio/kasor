import type { PublicSessionView } from "./session";

/** What the token page does with the checkout named in its address. */
export type ShelfStep = "stay" | "resume" | "drop";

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
  /** A Rip was tried on this page, whatever came of it. */
  tried: boolean;
};

/**
 * The token page keeps an unpaid checkout it can still pay into, sends a paid one on to the checkout page, and lets go
 * of one that ended, is another wallet's, another device's or another tab's.
 */
export function shelfStep(f: ShelfFacts): ShelfStep {
  if (f.ripping || f.heldElsewhere === undefined) return "stay";
  if (f.heldElsewhere || f.refused) return "drop";
  const s = f.session;
  if (!s) return "stay";
  switch (s.state) {
    case "opened":
      // A Rip refused on this page leaves its reservation reading as confirming until it is cancelled.
      if (s.confirming) return f.tried ? "stay" : "resume";
      return !f.holdsSecret || (f.wallet !== undefined && s.wallet !== f.wallet) ? "drop" : "stay";
    case "paid":
    case "revealed":
      return "resume";
    case "kept":
    case "sold":
    case "abandoned":
      return "drop";
  }
}
