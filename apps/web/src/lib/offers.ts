import type { Hidden } from "./hidden";
import { defaultPerps, type TicketSelection } from "./ticketAddress";

export type TicketKind = "perps" | "predictions";

export function ticketKinds(hidden: Hidden[]): TicketKind[] {
  return hidden.includes("predictions") ? ["perps"] : ["perps", "predictions"];
}

export function offeredSelection<S extends TicketSelection>(
  selection: S,
  hidden: Hidden[],
): S | typeof defaultPerps {
  return selection.tab === "predictions" && hidden.includes("predictions") ? defaultPerps : selection;
}
