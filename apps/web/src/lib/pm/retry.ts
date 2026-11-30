import { formatUsdc } from "../money";
import type { BetFigures } from "../predictRun";
import type { FailedWords } from "../wait";
import { type Market, marketQuote, type PmPick } from "./market";

/** What buying again needs, for a Loan that paid out without its swap. */
export type SwapRetry = { loanNumber: bigint; pm: PmPick; amount: bigint };

type Bought = { placed: true; signature: string } | { placed: false; maybe: boolean };
/**
 * `again`: the swap can be offered once more; false when the market is closed or the swap may already have landed. `words`:
 * absent when the wait's own sentence (the bet was not placed, the money is in the wallet) says it all.
 */
export type SwapAgain =
  | { placed: true; signature: string }
  | { placed: false; message: string; again: boolean; words?: FailedWords };

/** A swap that may have landed: the wait must not say it was not placed. */
export const UNCONFIRMED_WORDS: FailedWords = {
  line: "We could not confirm your bet",
  hint: "It may have gone through. Check your position on the Card before betting again.",
};

/** What the Player reads when a Loan's swap was not made, or may have been. */
export const swapNotMade = (amount: bigint) =>
  `The swap was not made. The ${formatUsdc(amount)} you borrowed is in your wallet.`;
export const SWAP_UNCONFIRMED =
  "Your Loan is open. We could not confirm the swap: it may have gone through. Check your position on the Card.";

/**
 * The swap again. The market is read afresh and the terms on offer now are always put to the Player first: the ones they
 * accepted are gone. Only a yes signs anything, with the minimum of the terms just shown.
 */
export async function swapAgain(input: {
  retry: SwapRetry;
  /** Seconds. */
  now: number;
  markets: () => Promise<Market[]>;
  confirm: (figures: BetFigures) => Promise<boolean>;
  buy: (pick: PmPick) => Promise<Bought>;
}): Promise<SwapAgain> {
  const { pm, amount } = input.retry;
  let listed: Market[];
  try {
    listed = await input.markets();
  } catch {
    const message = "The market could not be read. Try again in a moment.";
    return { placed: false, again: true, message, words: { hint: message } };
  }
  const market = listed.find((m) => m.market === pm.market);
  let terms: ReturnType<typeof marketQuote> | undefined;
  try {
    terms = market && marketQuote(market, pm.side, Number(amount), input.now);
  } catch {
    terms = undefined;
  }
  if (!terms) {
    const message = `This market is no longer open. The ${formatUsdc(amount)} you borrowed is in your wallet: repay it to take your Card back.`;
    return { placed: false, again: false, message, words: { hint: message } };
  }
  const payout = BigInt(terms.payout);
  const agreed = await input.confirm({
    amount,
    label: pm.side.toUpperCase(),
    priceUsd: BigInt(Math.round(terms.price * 1_000_000)),
    contractsMicro: payout,
    payoutUsd: payout,
    feeUsd: BigInt(terms.fee),
    costUsd: amount,
    stage: "after-loan",
  });
  if (!agreed) return { placed: false, again: true, message: swapNotMade(amount) };
  const bought = await input.buy({ ...pm, minimum: terms.minimum });
  if (bought.placed) return bought;
  return bought.maybe
    ? { placed: false, again: false, message: SWAP_UNCONFIRMED, words: UNCONFIRMED_WORDS }
    : { placed: false, again: true, message: swapNotMade(amount) };
}
