import type { Hidden } from "./hidden";
import { defaultPerps, defaultPredictions, type TicketSelection } from "./ticketAddress";

export type TicketKind = "perps" | "predictions";

const KINDS: TicketKind[] = ["perps", "predictions"];

/** Said on a Card where the visitor's country and the network leave no kind to trade with a Loan. */
export const NO_TRADE_OFFERED = "Borrowing to trade is not offered in your country.";

export function ticketKinds(hidden: Hidden[]): TicketKind[] {
  return KINDS.filter((kind) => !hidden.includes(kind));
}

/** Whether a ticket can open: a trade (the default) needs a kind left to trade; any other ticket, a seat, always can. */
export function ticketOffered(hidden: Hidden[], tab?: TicketSelection["tab"]): boolean {
  const trade = tab === undefined || KINDS.some((kind) => kind === tab);
  return !trade || ticketKinds(hidden).length > 0;
}

/** The selection a visitor is offered: the one asked for, or the other kind's start when theirs is hidden. */
export function offeredSelection<S extends TicketSelection>(
  selection: S,
  hidden: Hidden[],
): S | typeof defaultPerps | typeof defaultPredictions {
  if (!hidden.some((h) => h === selection.tab)) return selection;
  return selection.tab === "predictions" ? defaultPerps : defaultPredictions;
}
