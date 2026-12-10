export type StepWords = {
  name: string;
  doing: (amount: string) => string;
  done?: (amount: string) => string;
  failed?: string;
};

type PlaceWords = Required<StepWords>;

export const BORROW_STEP_WORDS: {
  secure: StepWords;
  borrow: StepWords;
  placeBet: PlaceWords;
  placeTrade: PlaceWords;
  placeSeat: PlaceWords;
  placePack: PlaceWords;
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
  placeSeat: {
    name: "Take your seat",
    doing: () => "Taking your seat",
    done: () => "Seat taken",
    failed: "The seat was not taken",
  },
  placePack: {
    name: "Rip the pack",
    doing: () => "Ripping the pack",
    done: () => "Pack ripped",
    failed: "The pack was not bought",
  },
};

export type BorrowKind = "bet" | "trade" | "seat" | "pack";

export const placeWords = (kind: BorrowKind): PlaceWords =>
  ({
    bet: BORROW_STEP_WORDS.placeBet,
    trade: BORROW_STEP_WORDS.placeTrade,
    seat: BORROW_STEP_WORDS.placeSeat,
    pack: BORROW_STEP_WORDS.placePack,
  })[kind];

const SELL_CARD: StepWords = { name: "Sell your Card", doing: () => "Selling your Card" };
const PAID: StepWords = {
  name: "Paid to your wallet",
  doing: (a) => `Paying ${a} to your wallet`,
  done: (a) => `Paid ${a} to your wallet`,
};

export type RunKind = "sell" | "repay" | "giveup" | "collect" | "close" | "claim";

export const RUN_STEP_WORDS: Record<RunKind, readonly StepWords[]> = {
  sell: [SELL_CARD, PAID],
  repay: [
    { name: "Repay your Loan", doing: (a) => `Repaying ${a}` },
    { name: "Card returned", doing: () => "Returning your Card", done: () => "Card returned" },
  ],
  giveup: [SELL_CARD, { name: "Loan repaid", doing: () => "Confirming your payout" }, PAID],
  collect: [{ name: "Collect your share", doing: (a) => `Collecting ${a}` }, PAID],
  claim: [{ name: "Claim your winnings", doing: (a) => `Claiming ${a}` }, PAID],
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

export const RUN_UNSURE_LINE = "We can't tell yet if it went through";

export const RUN_FAILED_LINE: Record<RunKind, string> = {
  close: "The trade was not closed",
  sell: "Your Card was not sold",
  repay: "The Loan was not repaid",
  giveup: "Your Card was not sold",
  collect: "Your share was not collected",
  claim: "Your winnings were not claimed",
};

export const PAYOUT_CONFIRMED_LINE = "Transaction confirmed";
