import { drawDeadline } from "@kasor/sdk";
import { drawLimit, type Limits } from "../borrow";
import type { Reveal } from "../flow";
import { offeredOnLoan } from "./bets";
import type { Market, Network } from "./market";

/** A Card the Player can borrow against for a bet: what it lends, and when the Loan would be due. */
export type BetCard = { reveal: Reveal; range: { min: bigint; max: bigint }; deadline: bigint };

/** The Player's Cards that can fund a bet on this market now: the same rules as the Card's own ticket. */
export function cardsToBetWith(input: {
  cards: readonly Reveal[];
  limits: Limits;
  market: Pick<Market, "end">;
  now: number;
  network: Network;
}): BetCard[] {
  const now = BigInt(input.now);
  return input.cards.flatMap((reveal) => {
    const { range } = drawLimit(reveal.buyback, input.limits);
    if (!range || !reveal.buybackEndsAt) return [];
    const windowEnd = BigInt(Math.floor(reveal.buybackEndsAt.getTime() / 1000));
    const due = drawDeadline({ limits: input.limits, windowEnd, now });
    if (!due.ok || !offeredOnLoan(input.market, due.deadline, input.network)) return [];
    return [{ reveal, range, deadline: due.deadline }];
  });
}
