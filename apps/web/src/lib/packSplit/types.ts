import type { SplitStandard } from "@kasor/sdk";
import type { Pack } from "@/lib/packs";
import type { SplitContext } from "@/lib/tokenPack/community";

export const SPLIT_QUESTION_IDS = [
  "rarity",
  "types",
  "region",
  "family",
  "crew",
  "role",
  "era",
  "grade",
  "tier",
  "beat-the-pack",
  "gen1",
] as const;
export type SplitQuestionId = (typeof SPLIT_QUESTION_IDS)[number];

export type SeatTarget =
  | { split: string; answer: number }
  /** `label`: the answer as the Player saw it; the open is refused when the server's answer there reads otherwise. */
  | { machine: string; question: SplitQuestionId; answer: number; label?: string };

export type QuestionPrices = {
  id: SplitQuestionId;
  title: string;
  answers: { label: string; price: string; odds: number }[];
};

export type SplitStateName = "Open" | "Full" | "Paid" | "Done" | "Refunding" | "Reimbursed" | "Cancelled";

/** A split a Player holds an Answer in, with its pack when the pack is still offered. */
export type SeatedSplit = { split: SplitSummary; pack?: Pack | undefined };

export type SplitScore =
  | {
      unscored: "no-page-context" | "not-delivered" | "reimbursed" | "winner-unverified" | "value-unverified";
    }
  | {
      scored: {
        mint: string;
        split: string;
        winner: string;
        card: string;
        insuredValueCents: number;
        memo: string;
        delivery: string;
      };
    };

export type SplitSummary = {
  score?: SplitScore;
  context?: SplitContext;
  address: string;
  id: string;
  state: SplitStateName | "Closed";
  machine: string | undefined;
  question: SplitQuestionId | undefined;
  title: string;
  answers: { label: string; price: string; holder?: string; refunded: boolean }[];
  joinDeadline: number;
  buyDeadline: number;
  decideDeadline: number;
  /** The decided Card and the answer it made true; `standard` is recorded since pNFT and Legacy Cards can be handed over. */
  outcome?: {
    card: string;
    rarity?: string;
    answer: number;
    standard?: SplitStandard;
    /** "How rare is it?": the graded copies the Card was decided by, null when it had no count. */
    population?: number | null;
  };
};
