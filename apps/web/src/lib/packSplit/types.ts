// What the Pack Split routes return to the app (ticket 77). Amounts are micro-USDC as strings; times are unix seconds.

export const SPLIT_QUESTION_IDS = ["tier", "beat-the-pack", "grade", "gen1"] as const;
export type SplitQuestionId = (typeof SPLIT_QUESTION_IDS)[number];

/**
 * The seat a Loan pays for: an answer free in a split that is filling (one approval: the Draw and the join), or an answer in
 * a new split (two approvals: the Draw to the Player's wallet, then the Player opens the split).
 */
export type SeatTarget =
  | { split: string; answer: number }
  | { machine: string; question: SplitQuestionId; answer: number };

/** One question as a pack asks it today: its answers' fresh prices and their share of the pack's recent pulls. */
export type QuestionPrices = {
  id: SplitQuestionId;
  title: string;
  answers: { label: string; price: string; odds: number }[];
};

export type SplitStateName = "Open" | "Full" | "Paid" | "Done" | "Refunding" | "Reimbursed" | "Cancelled";

/** One split as the app sees it: the chain's state, named by the server's record, and the Card once one was confirmed. */
export type SplitSummary = {
  address: string;
  id: string;
  /** "Closed" once the split's account is gone; its outcome, when it had one, stays. */
  state: SplitStateName | "Closed";
  machine: string | undefined;
  question: SplitQuestionId | undefined;
  /** The question as the pack asks it ("Worth $25 or more?"); "Pack Split" when the server has no record. */
  title: string;
  answers: { label: string; price: string; holder?: string; refunded: boolean }[];
  joinDeadline: number;
  buyDeadline: number;
  decideDeadline: number;
  outcome?: { card: string; answer: number };
};
