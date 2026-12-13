import type { Hidden } from "./hidden";
import { defaultPerps, defaultPredictions, defaultRip, type TicketSelection } from "./ticketAddress";

export type TicketKind = "perps" | "predictions";

const KINDS: TicketKind[] = ["perps", "predictions"];

/** Said on Rip again where the visitor's country and the network leave no kind to trade with a Loan. */
export const NO_TRADE_OFFERED = "Borrowing to trade is not offered in your country.";

export function ticketKinds(hidden: Hidden[]): TicketKind[] {
  return KINDS.filter((kind) => !hidden.includes(kind));
}

const USES: Record<TicketKind, string> = { perps: "trade", predictions: "bet" };

/** What a Card's Borrow is for: the kinds of trade left, then Rip again where it is on ("trade, bet or rip again"). */
export function borrowUseWords(hidden: Hidden[], ripAgain = true): string {
  const uses = [...ticketKinds(hidden).map((kind) => USES[kind]), ...(ripAgain ? ["rip again"] : [])];
  return uses.length <= 1 ? (uses[0] ?? "") : `${uses.slice(0, -1).join(", ")} or ${uses.at(-1)}`;
}

/** What a Card's Borrow is for, as its button says it. */
export function borrowUses(hidden: Hidden[], ripAgain = true): string {
  const uses = borrowUseWords(hidden, ripAgain);
  return uses ? `to ${uses}` : "";
}

/** The selection a visitor is offered: the one asked for, or the other kind's start when theirs is hidden, or Rip again when no kind is left. */
export function offeredSelection<S extends TicketSelection>(
  selection: S,
  hidden: Hidden[],
): S | typeof defaultPerps | typeof defaultPredictions | typeof defaultRip {
  if (!hidden.some((h) => h === selection.tab)) return selection;
  const other = ticketKinds(hidden)[0];
  return other === "perps" ? defaultPerps : other === "predictions" ? defaultPredictions : defaultRip;
}
