import type { Address } from "@solana/kit";
import type { AttestResult } from "@/server/attestor";
import type { DrawConfig } from "../chain";
import type { ShownDraw } from "../drawCheck";
import type { Reveal, Ripped } from "../flow";
import type { LoanRef } from "../loanRef";
import type { SeatTarget } from "../packSplit/types";
import type { SwapAsk } from "../pm/bundle";
import type { StoredBet } from "../predict/store";
import type { BetFigures } from "../predictRun";
import type { ChoiceOf, FollowUpKind } from "../ticketChoice";
import type { SimulatedTrade } from "../trade";
import type { FailedWords, WaitProgress } from "../wait";
import type { AppWallet } from "../wallet/types";

export type OpenAttempt = { split: string; signature: string; lastValidBlockHeight: bigint };

/** A new split to open with the borrowed money: what it may cost, and the open whose answer was lost, if any. */
export type SeatOpen = Extract<SeatTarget, { machine: string }> & { maxPrice: bigint; attempt?: OpenAttempt };

/**
 * The one table of follow-ups. `carry` is what a failed follow-up hands to its next try (`true`: nothing but the offer);
 * `result` is what a placed one gives back. A kind added to `TicketChoice` without a row here, and an adapter in
 * `followUps()`, does not compile.
 */
export type FollowUpKinds = {
  perps: { carry: true; result: { trade: SimulatedTrade } };
  predict: { carry: true; result: { bet: StoredBet } };
  pm: { carry: never; result: Record<string, never> };
  seat: { carry: never; result: { split: string } };
  newSplit: { carry: SeatOpen; result: { split: string } };
  pack: { carry: PackCarry; result: { ripped: Ripped } };
};

/** A pack's next try: the purchase to follow when its payment may have landed, else a new purchase. */
export type PackCarry = { purchaseId?: string };

export type Carry<K extends FollowUpKind> = FollowUpKinds[K]["carry"];

/** What a placed follow-up gives the session: a trade or a bet to show, a split to land on, or a pack's Card. */
export type Placed = { trade?: SimulatedTrade; bet?: StoredBet; split?: string; ripped?: Ripped };

import type { Network } from "../config";

export type { Network };

export type CheckCtx<K extends FollowUpKind> = {
  choice: ChoiceOf<K>;
  player: string;
  network: Network;
  config: DrawConfig;
  /** The Player decides on terms that moved since the ticket showed them. */
  confirm: (figures: BetFigures) => Promise<boolean>;
};

export type Checked<K extends FollowUpKind> =
  | { ok: true; choice: ChoiceOf<K> }
  | { ok: false; message: string; cancelled?: boolean; chooseAgain?: boolean };

export type DrawExtras = { swap?: SwapAsk; split?: { split: string; answer: number } };

export type AttestedDraw = Extract<AttestResult, { ok: true }>;

/** What the Draw check must also find in the transaction, and the lookup tables it needs to read it. */
export type DrawExpect = { shown: Pick<ShownDraw, "swap" | "split">; tables?: Record<Address, Address[]> };

export type KeptAttempt = { signature: string; lastValidBlockHeight: bigint };

type RecordAt<K extends FollowUpKind> = {
  ref: LoanRef;
  choice: ChoiceOf<K>;
  owner: string;
  attempt: KeptAttempt;
};

/** Something that goes inside the Draw transaction, so it lands with the Loan or not at all. */
export type Rider<K extends FollowUpKind> = {
  ask: (choice: ChoiceOf<K>) => DrawExtras;
  expect: (choice: ChoiceOf<K>, attested: AttestedDraw) => Promise<DrawExpect>;
  /** A Draw that surely did not land means the rider's own target is gone (an open split's seat was taken). */
  notLanded?: "seat-gone";
  /** Why the network refused the Draw in simulation, when its logs show the rider's own part refused it. */
  refused?: (logs: readonly string[]) => { why: "bet-moved"; message: string } | undefined;
  /** A record kept before the send, so a lost answer survives a reload (the prediction-market bet). */
  record?: {
    /** Kept before the send; a refusal names why nothing was sent. */
    keep: (at: RecordAt<K>) => Promise<{ ok: true } | { ok: false; message: string }>;
    resolve: (at: RecordAt<K> & { landed: boolean }) => Promise<void>;
  };
};

export type AfterCtx<K extends FollowUpKind> = {
  choice: ChoiceOf<K>;
  ref: LoanRef;
  reveal: Reveal;
  network: Network;
  /** Guarded by the run: once the Player has left, it signs nothing. */
  wallet: AppWallet;
  progress: (progress: WaitProgress) => void;
  confirm: (figures: BetFigures) => Promise<boolean>;
  /** False once the Player has left this run. */
  current: () => boolean;
  /** What the failed try handed on, when this is a try again. */
  carry?: Carry<K>;
};

export type AfterResult<K extends FollowUpKind> =
  | { ok: true; placed: FollowUpKinds[K]["result"] }
  | { ok: false; message: string; words?: FailedWords; again?: Carry<K> };

/**
 * One Borrow follow-up, in up to three parts: a check before anything is signed, a rider inside the Draw transaction,
 * and an action after the Draw has landed, called again on retry with what it carried from the failed try.
 */
export type FollowUp<K extends FollowUpKind> = {
  check?: (ctx: CheckCtx<K>) => Promise<Checked<K>>;
  rider?: Rider<K>;
  after?: (ctx: AfterCtx<K>) => Promise<AfterResult<K>>;
  /** `after` spends the Player's wallet, not the Loan: its retry does not need the Loan still drawn. */
  ownMoney?: true;
};

export type FollowUps = { [K in FollowUpKind]: FollowUp<K> };

/** The adapter for a choice, typed by the choice's own kind. */
export function followUpOf<K extends FollowUpKind>(all: FollowUps, choice: ChoiceOf<K>): FollowUp<K> {
  return all[choice.kind as K] as FollowUp<K>;
}
