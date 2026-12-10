import type { Leverage, Side } from "./borrow";
import type { MarketKey } from "./markets";
import type { SeatTarget } from "./packSplit/types";
import type { PmPick } from "./pm/market";
import type { BetPick } from "./predictRun";

/** What each Borrow follow-up asks for, beside the amount and the Deadline every choice carries. */
export type FollowUpTerms = {
  perps: { market: MarketKey; side: Side; leverage: Leverage };
  predict: { pick: BetPick; title: string };
  pm: { pm: PmPick };
  seat: { seat: Extract<SeatTarget, { split: string }>; label: string };
  newSplit: { seat: Extract<SeatTarget, { machine: string }>; label: string };
  /** Another pack, paid with what the Card borrows and, when it cannot cover the price, the rest from the wallet. */
  pack: { pack: { code: string; price: bigint; name: string } };
};

export type FollowUpKind = keyof FollowUpTerms;

/** A choice for one follow-up kind; over several kinds, the union tagged by `kind`. */
export type ChoiceOf<K extends FollowUpKind> = K extends FollowUpKind
  ? { kind: K; principal: bigint; minDeadline: bigint; email?: string } & FollowUpTerms[K]
  : never;

/** The Borrow ticket's choice: the amount, the Deadline and the follow-up it is borrowed for, tagged by its kind. */
export type TicketChoice = ChoiceOf<FollowUpKind>;

export type SeatChoice = ChoiceOf<"seat"> | ChoiceOf<"newSplit">;
