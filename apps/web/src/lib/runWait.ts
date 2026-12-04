import { approvalLine } from "./approval";
import {
  PAYOUT_CONFIRMED_LINE,
  RUN_FAILED_LINE,
  RUN_STEP_WORDS,
  RUN_UNSURE_LINE,
  type RunKind,
} from "./stepWords";
import type { DotState } from "./wait";

export type { RunKind };

export type RunState =
  | { run: RunKind; phase: "running"; step: number; approving: boolean }
  | { run: RunKind; phase: "done" }
  | {
      run: RunKind;
      phase: "failed";
      step: number;
      message: string;
      unsure?: boolean;
      payoutUnread?: boolean;
    };

export type RunEvent =
  | { type: "progress"; step: number; approving: boolean }
  | { type: "done" }
  | { type: "failed"; message: string; unsure?: boolean; payoutUnread?: boolean };

export const startRun = (run: RunKind): RunState => ({ run, phase: "running", step: 0, approving: false });

export const isRunState = (state: object): state is RunState => "run" in state;

export function runReduce(state: RunState, event: RunEvent): RunState {
  if (state.phase !== "running") return state;
  if (event.type === "done") return { run: state.run, phase: "done" };
  if (event.type === "failed")
    return {
      run: state.run,
      phase: "failed",
      step: state.step,
      message: event.message,
      ...(event.unsure ? { unsure: true } : {}),
      ...(event.payoutUnread ? { payoutUnread: true } : {}),
    };
  const last = RUN_STEP_WORDS[state.run].length - 1;
  const step = Math.min(Math.max(event.step, state.step), last);
  return { run: state.run, phase: "running", step, approving: event.approving };
}

export const runStepNames = (run: RunKind): string[] => RUN_STEP_WORDS[run].map((s) => s.name);

export function runDots(state: RunState): DotState[] {
  const steps = RUN_STEP_WORDS[state.run];
  if (state.phase === "done") return steps.map(() => "done");
  return steps.map((_, i) =>
    i < state.step ? "done" : i > state.step ? "todo" : state.phase === "failed" ? "failed" : "now",
  );
}

export function runWords(
  state: RunState,
  ctx: { amount: string; walletName: string },
): { line: string; hint?: string } {
  const steps = RUN_STEP_WORDS[state.run];
  if (state.phase === "done") {
    const last = steps[steps.length - 1];
    return { line: (last.done ?? last.doing)(ctx.amount) };
  }
  if (state.phase === "failed") {
    if (state.payoutUnread) return { line: PAYOUT_CONFIRMED_LINE, hint: state.message };
    const failed = steps[state.step]?.failed ?? RUN_FAILED_LINE[state.run];
    return { line: state.unsure ? RUN_UNSURE_LINE : failed, hint: state.message };
  }
  const line = steps[state.step].doing(ctx.amount);
  const hint = state.approving ? approvalLine(ctx.walletName) : undefined;
  return hint ? { line, hint } : { line };
}
