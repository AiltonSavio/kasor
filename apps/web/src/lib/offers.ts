import type { Hidden } from "./hidden";
import { defaultPerps, defaultPredictions, type TicketSelection } from "./ticketAddress";

export type TicketKind = "perps" | "predictions";

const KINDS: TicketKind[] = ["perps", "predictions"];

export function ticketKinds(hidden: Hidden[]): TicketKind[] {
  return KINDS.filter((kind) => !hidden.includes(kind));
}

/** The selection a visitor is offered: the one asked for, or the other kind's start when theirs is hidden. */
export function offeredSelection<S extends TicketSelection>(
  selection: S,
  hidden: Hidden[],
): S | typeof defaultPerps | typeof defaultPredictions {
  if (!hidden.some((h) => h === selection.tab)) return selection;
  return selection.tab === "predictions" ? defaultPerps : defaultPredictions;
}
