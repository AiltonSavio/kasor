import type { Hidden } from "./hidden";
import { defaultRip, type TicketSelection } from "./ticketAddress";

export type TicketKind = "perps";

const KINDS: TicketKind[] = ["perps"];

/** Said on Rip again where the visitor's country and the network leave no kind to trade with a Loan. */
export const NO_TRADE_OFFERED = "Borrowing to trade is not offered in your country.";

export function ticketKinds(hidden: Hidden[]): TicketKind[] {
  return KINDS.filter((kind) => !hidden.includes(kind));
}

const USES: Record<TicketKind, string> = { perps: "trade" };

/** What a Card's Borrow is for: the kinds of trade left, then Rip again where it is on ("trade or rip again"). */
export function borrowUseWords(hidden: Hidden[], ripAgain = true): string {
  if (hidden.includes("borrow")) return "";
  const uses = [...ticketKinds(hidden).map((kind) => USES[kind]), ...(ripAgain ? ["rip again"] : [])];
  return uses.length <= 1 ? (uses[0] ?? "") : `${uses.slice(0, -1).join(", ")} or ${uses.at(-1)}`;
}

/** What a Card's Borrow is for, as its button says it. */
export function borrowUses(hidden: Hidden[], ripAgain = true): string {
  const uses = borrowUseWords(hidden, ripAgain);
  return uses ? `to ${uses}` : "";
}

/** The selection a visitor is offered: the one asked for, or Rip again when the trade is hidden. */
export function offeredSelection<S extends TicketSelection>(
  selection: S,
  hidden: Hidden[],
): S | typeof defaultRip {
  if (!hidden.some((h) => h === selection.tab)) return selection;
  return defaultRip;
}
