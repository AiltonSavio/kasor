export type OwnedCardScreen = "sold" | "wait" | "checking" | "ticket" | "held" | "owned";

/** The one screen a Card the Player holds shows, in the order its states win. */
export function ownedCardScreen(s: {
  sold: boolean;
  waiting: boolean;
  checkingChain: boolean;
  ticket: boolean;
  held: boolean;
}): OwnedCardScreen {
  if (s.sold) return "sold";
  if (s.waiting) return "wait";
  if (s.checkingChain) return "checking";
  if (s.ticket) return "ticket";
  return s.held ? "held" : "owned";
}

/** The trade ticket has its own address: the router scrolls it, and Back keeps the browser's offset. */
export const scrollKeyOf = (screen: OwnedCardScreen): OwnedCardScreen | undefined =>
  screen === "ticket" ? undefined : screen;
