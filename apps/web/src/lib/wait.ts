import { approvalLine } from "./approval";
import { BORROW_STEP_WORDS, type BorrowKind, placeWords } from "./stepWords";

/**
 * The wait after Place bet or Open trade (round 19, "B · The Card takes the stage"): three real steps, reported by the borrow run
 * as they happen, never on a timer. Secure your Card (the Card goes into its Custody; skipped when it already is), Borrow (the
 * Loan pays out), Place (the bet or the trade).
 */
export type WaitStep = "secure" | "borrow" | "place";
export const WAIT_STEPS: readonly WaitStep[] = ["secure", "borrow", "place"];

/**
 * What the run reports: the step it is on, whether the wallet is asked to approve right now, and, while it waits for Collector
 * Crypt's fresh price, the moment that price is ready (ms).
 */
export type WaitProgress = { step: WaitStep; approving: boolean; freshPriceAt?: number };

/** Said in place of the failed wait's own sentence, when that would be wrong (the bet may have been placed) or not enough. */
export type FailedWords = { line?: string; hint: string };

export type WaitEvent =
  | ({ type: "progress" } & WaitProgress)
  | { type: "done" }
  /**
   * `borrowed`: the Loan paid out before the failure, so the money is in the Player's wallet. `freshPriceAt`: the price offer
   * ran out, and a fresh one is ready then (ms).
   */
  | { type: "failed"; borrowed: boolean; message: string; freshPriceAt?: number; words?: FailedWords };

export type WaitState =
  | { phase: "running"; step: WaitStep; approving: boolean; freshPriceAt?: number }
  | { phase: "done" }
  | {
      phase: "failed";
      step: WaitStep;
      borrowed: boolean;
      message: string;
      freshPriceAt?: number;
      words?: FailedWords;
    };

export type DotState = "done" | "now" | "todo" | "failed";

export const startWait = (resume: boolean): WaitState => ({
  phase: "running",
  step: resume ? "borrow" : "secure",
  approving: false,
});

const order = (step: WaitStep) => WAIT_STEPS.indexOf(step);

/** The next state: a step only moves forward; done and failed are final. */
export function waitReduce(state: WaitState, event: WaitEvent): WaitState {
  if (state.phase !== "running") return state;
  if (event.type === "done") return { phase: "done" };
  if (event.type === "failed") {
    return {
      phase: "failed",
      step: event.borrowed ? "place" : state.step,
      borrowed: event.borrowed,
      message: event.message,
      ...(event.words ? { words: event.words } : {}),
      ...(event.freshPriceAt !== undefined && !event.borrowed ? { freshPriceAt: event.freshPriceAt } : {}),
    };
  }
  if (order(event.step) < order(state.step)) return state;
  return {
    phase: "running",
    step: event.step,
    approving: event.approving,
    ...(event.freshPriceAt !== undefined ? { freshPriceAt: event.freshPriceAt } : {}),
  };
}

/** The three dots under the Card. */
export function dotsOf(state: WaitState): DotState[] {
  if (state.phase === "done") return ["done", "done", "done"];
  const at = order(state.step);
  return WAIT_STEPS.map((_, i) =>
    i < at ? "done" : i > at ? "todo" : state.phase === "failed" ? "failed" : "now",
  );
}

/** Whole seconds until `at` (ms), never below zero. */
export const secondsUntil = (at: number, now: number): number => Math.max(0, Math.ceil((at - now) / 1000));

/**
 * The one ivory line under the dots, and the steel hint under it when there is one. `now` (ms) counts down to a fresh price.
 */
export function waitWords(
  state: WaitState,
  ctx: { kind: BorrowKind; amount: string; walletName: string; now?: number },
): { line: string; hint?: string } {
  const now = ctx.now ?? Date.now();
  const place = placeWords(ctx.kind);
  if (state.phase === "done") return { line: place.done(ctx.amount) };
  if (state.phase === "failed") {
    const line = place.failed;
    if (state.freshPriceAt !== undefined) {
      return {
        line,
        hint: `Collector Crypt's price offer ran out. A fresh one is ready in ${secondsUntil(state.freshPriceAt, now)} s, and we will try again then. Your Card is safe: Back leaves it in its Custody.`,
      };
    }
    if (state.words) return { line: state.words.line ?? line, hint: state.words.hint };
    return {
      line,
      hint: state.borrowed ? `The ${ctx.amount} you borrowed is in your wallet.` : state.message,
    };
  }
  if (state.freshPriceAt !== undefined) {
    return { line: "Getting a fresh price", hint: `Ready in ${secondsUntil(state.freshPriceAt, now)} s` };
  }
  const line =
    state.step === "secure"
      ? BORROW_STEP_WORDS.secure.doing(ctx.amount)
      : state.step === "borrow"
        ? BORROW_STEP_WORDS.borrow.doing(ctx.amount)
        : place.doing(ctx.amount);
  return state.approving ? { line, hint: approvalLine(ctx.walletName, false) } : { line };
}

/**
 * After a result, keep the wait on the Card's address until the
 * Card's screen has read the new Loan, so nothing of the ticket shows between the result and the live Card. A failed read still
 * closes the wait.
 */
export async function handOverToCard(steps: {
  navigate: () => void;
  reload: () => Promise<void>;
  closeWait: () => void;
}): Promise<void> {
  steps.navigate();
  await steps.reload().catch(() => undefined);
  steps.closeWait();
}

/**
 * After a Loan paid out: the screen becomes the live Card from that confirmed fact, never from a read of the Card, which a
 * node that has not caught up yet (or a busy network) can answer with the Card as it was before, Keep, Sell and Borrow.
 */
export function handOverToLoan(steps: {
  navigate: () => void;
  showLoan: () => void;
  closeWait: () => void;
}): Promise<void> {
  return handOverToCard({ ...steps, reload: async () => steps.showLoan() });
}

export type WaitAction =
  | "see-card"
  | "retry-bet"
  | "retry-trade"
  | "retry-seat"
  | "repay"
  | "give-up"
  | "not-now"
  | "continue"
  | "back";

/**
 * The buttons under the wait's result. After a Loan paid out: the bet, the trade or the new split again (when there is one to place), Repay, Give up
 * and Not now. A failure before the Loan with the Card already in its Custody offers Continue, which runs the borrow again
 * from there, so a read the network turned away is not a dead end that needs a reload.
 */
export function waitActions(
  state: WaitState,
  options: { betRetry: boolean; tradeRetry?: boolean; seatRetry?: boolean; canContinue: boolean },
): WaitAction[] {
  if (state.phase === "done") return ["see-card"];
  // the wait for a fresh price can run past a minute: Back stops it (before the Deposit nothing has been signed)
  if (state.phase === "running") return state.freshPriceAt !== undefined ? ["back"] : [];
  if (state.borrowed) {
    // Three ways on fit under the Card on a phone: with the bet to try again, giving the Card up is left to the Card's own
    // screen, where "Not now" leads.
    if (options.betRetry) return ["retry-bet", "repay", "not-now"];
    if (options.seatRetry) return ["retry-seat", "repay", "not-now"];
    return options.tradeRetry ? ["retry-trade", "repay", "not-now"] : ["repay", "give-up", "not-now"];
  }
  return options.canContinue ? ["continue", "back"] : ["back"];
}
