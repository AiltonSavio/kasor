import { approvalLine } from "./approval";
import { BORROW_STEP_WORDS, type BorrowKind, placeWords } from "./stepWords";

export type WaitStep = "secure" | "borrow" | "place";
export const WAIT_STEPS: readonly WaitStep[] = ["secure", "borrow", "place"];

export type WaitProgress = { step: WaitStep; approving: boolean; freshPriceAt?: number };

export type FailedWords = { line?: string; hint: string };

export type WaitEvent =
  | ({ type: "progress" } & WaitProgress)
  | { type: "done" }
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

export function dotsOf(state: WaitState): DotState[] {
  if (state.phase === "done") return ["done", "done", "done"];
  const at = order(state.step);
  return WAIT_STEPS.map((_, i) =>
    i < at ? "done" : i > at ? "todo" : state.phase === "failed" ? "failed" : "now",
  );
}

export const secondsUntil = (at: number, now: number): number => Math.max(0, Math.ceil((at - now) / 1000));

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

export async function handOverToCard(steps: {
  navigate: () => void;
  reload: () => Promise<void>;
  closeWait: () => void;
}): Promise<void> {
  steps.navigate();
  await steps.reload().catch(() => undefined);
  steps.closeWait();
}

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

export function waitActions(
  state: WaitState,
  options: { betRetry: boolean; tradeRetry?: boolean; seatRetry?: boolean; canContinue: boolean },
): WaitAction[] {
  if (state.phase === "done") return ["see-card"];
  if (state.phase === "running") return state.freshPriceAt !== undefined ? ["back"] : [];
  if (state.borrowed) {
    if (options.betRetry) return ["retry-bet", "repay", "not-now"];
    if (options.seatRetry) return ["retry-seat", "repay", "not-now"];
    return options.tradeRetry ? ["retry-trade", "repay", "not-now"] : ["repay", "give-up", "not-now"];
  }
  return options.canContinue ? ["continue", "back"] : ["back"];
}
