/**
 * Every word the wait screen says about a step, in one place: the borrow run's three steps and the steps of Sell, Repay, Give up
 * and Collect. `name` is what a screen reader hears for the dot, `doing` the line while the step is in progress, `done` the line
 * once the whole run has ended. `amount` is the dollar figure of that run, "$9.50".
 */
export type StepWords = {
  name: string;
  doing: (amount: string) => string;
  done?: (amount: string) => string;
  /** The line over a run that stopped on this step. */
  failed?: string;
};

type PlaceWords = Required<StepWords>;

export const BORROW_STEP_WORDS: {
  secure: StepWords;
  borrow: StepWords;
  placeBet: PlaceWords;
  placeTrade: PlaceWords;
  placeSeat: PlaceWords;
} = {
  secure: { name: "Secure your Card", doing: () => "Securing your Card" },
  borrow: { name: "Borrow", doing: (amount: string) => `Borrowing ${amount}` },
  placeBet: {
    name: "Place your bet",
    doing: () => "Placing your bet",
    done: () => "Bet placed",
    failed: "The bet was not placed",
  },
  placeTrade: {
    name: "Open the trade",
    doing: () => "Opening the trade",
    done: () => "Trade open",
    failed: "The trade was not opened",
  },
  // ticket 77: the Loan pays for a Pack Split seat
  placeSeat: {
    name: "Take your seat",
    doing: () => "Taking your seat",
    done: () => "Seat taken",
    failed: "The seat was not taken",
  },
};

/** What a borrow is for: a bet, a perp trade, or a Pack Split seat. */
export type BorrowKind = "bet" | "trade" | "seat";

/** The words of a borrow's last step, by what the borrow is for. */
export const placeWords = (kind: BorrowKind): PlaceWords =>
  ({
    bet: BORROW_STEP_WORDS.placeBet,
    trade: BORROW_STEP_WORDS.placeTrade,
    seat: BORROW_STEP_WORDS.placeSeat,
  })[kind];

const SELL_CARD: StepWords = { name: "Sell your Card", doing: () => "Selling your Card" };
const PAID: StepWords = {
  name: "Paid to your wallet",
  doing: (a) => `Paying ${a} to your wallet`,
  done: (a) => `Paid ${a} to your wallet`,
};

export type RunKind = "sell" | "repay" | "giveup" | "collect" | "close";

/** The steps of each run, in order. A run's last step's `done` line is its result. */
export const RUN_STEP_WORDS: Record<RunKind, readonly StepWords[]> = {
  sell: [SELL_CARD, PAID],
  repay: [
    { name: "Repay your Loan", doing: (a) => `Repaying ${a}` },
    { name: "Card returned", doing: () => "Returning your Card", done: () => "Card returned" },
  ],
  // the Loan is repaid by the sale itself; what this step waits on is the read of the payout that shows it
  giveup: [SELL_CARD, { name: "Loan repaid", doing: () => "Confirming your payout" }, PAID],
  collect: [{ name: "Collect your share", doing: (a) => `Collecting ${a}` }, PAID],
  // Close trade on a real Phoenix trade (ticket 69): the close, then the withdraw of its USDC to the wallet.
  close: [
    {
      name: "Close the trade",
      doing: () => "Closing your trade on Phoenix",
      failed: "The trade was not closed",
    },
    {
      name: "Back in your wallet",
      doing: (a) => `Moving ${a} to your wallet`,
      done: (a) => `${a} back in your wallet`,
      failed: "Your trade is closed. Its USDC is still on Phoenix",
    },
  ],
};

/** The line over a run whose send left but whose answer was lost: it may have landed, so it does not say it failed. */
export const RUN_UNSURE_LINE = "We can't tell yet if it went through";

/** The line over a failed run, naming what did not happen, unless the step it stopped on says it itself. */
export const RUN_FAILED_LINE: Record<RunKind, string> = {
  close: "The trade was not closed",
  sell: "Your Card was not sold",
  repay: "The Loan was not repaid",
  giveup: "Your Card was not sold",
  collect: "Your share was not collected",
};

/** The send succeeded, but its payout details could not be read. */
export const PAYOUT_CONFIRMED_LINE = "Transaction confirmed";
