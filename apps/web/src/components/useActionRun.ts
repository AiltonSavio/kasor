"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { describeError } from "@/lib/flow";
import { SendMaybeLanded } from "@/lib/rpcRetry";
import { type RunKind, type RunState, runDots, runReduce, startRun } from "@/lib/runWait";
import type { AppWallet } from "@/lib/wallet/types";

/** How long a finished run stays on the wait before its receipt takes over; a tap goes at once. */
export const RESULT_HOLD_MS = 1_500;

/** What the work tells the wait as it goes: each call is something the chain has confirmed. */
export type Report = {
  /** Step `i` is now the one in progress: every step before it is confirmed. */
  step: (i: number) => void;
  /** The wallet is being asked to approve (or has answered). */
  approving: (on: boolean) => void;
  /** The figure the chain says moved, once it is known: "$9.47". */
  amount: (text: string) => void;
};

/** An error that ends a run for good: nothing to try again, the Player goes back to the screen before. */
export class RunStopped extends Error {}

export type RunStart = {
  run: RunKind;
  amount: string;
  walletName: string;
  /** Does the transaction(s), reporting each confirmed step. Throws to fail the run. */
  work: (report: Report) => Promise<void>;
  /** What happens once the result has been read (the receipt screen); runs once. */
  finish: () => void;
  /** Where Back after a failure goes, besides closing the wait. */
  back?: () => void;
  /** The one sentence for a failure; defaults to the app's own. */
  describe?: (e: unknown) => string;
};

export type ActionWait = {
  state: RunState;
  amount: string;
  walletName: string /** Whether Try again is offered: not after a stop, nor when the send may have landed. */;
  retry: boolean;
};

/** One run at a time: a second tap while a run is under way, or Try again pressed twice, starts nothing more. */
export function useActionRun() {
  const [wait, setWait] = useState<ActionWait>();
  const flying = useRef(false);
  const last = useRef<RunStart>(undefined);
  const finishing = useRef<(() => void) | undefined>(undefined);
  const stepAt = useRef(0);
  // each run has a number; leaving a wait that never settles moves it on, so that run's late answers change nothing
  const generation = useRef(0);

  const begin = useCallback(async (run: RunStart) => {
    if (flying.current) return;
    flying.current = true;
    last.current = run;
    stepAt.current = 0;
    const mine = ++generation.current;
    const current = () => generation.current === mine;
    setWait({ state: startRun(run.run), amount: run.amount, walletName: run.walletName, retry: true });
    const apply = (event: Parameters<typeof runReduce>[1]) =>
      current() && setWait((w) => (w ? { ...w, state: runReduce(w.state, event) } : w));
    try {
      await run.work({
        step: (i) => {
          stepAt.current = Math.max(stepAt.current, i);
          apply({ type: "progress", step: i, approving: false });
        },
        approving: (on) => apply({ type: "progress", step: stepAt.current, approving: on }),
        amount: (text) => current() && setWait((w) => (w ? { ...w, amount: text } : w)),
      });
      if (!current()) return;
      finishing.current = run.finish;
      apply({ type: "done" });
    } catch (e) {
      if (!current()) return;
      const stopped = e instanceof RunStopped;
      const unsure = e instanceof SendMaybeLanded;
      const message = stopped ? e.message : (run.describe ?? describeError)(e);
      setWait((w) =>
        w
          ? {
              ...w,
              state: runReduce(w.state, { type: "failed", message, ...(unsure ? { unsure: true } : {}) }),
              retry: !stopped && !unsure,
            }
          : w,
      );
    } finally {
      if (current()) flying.current = false;
    }
  }, []);

  /** Try again: the same run, from its first step. */
  const retry = useCallback(() => {
    if (last.current) void begin(last.current);
  }, [begin]);

  /** The result is read: the wait closes and the receipt takes over. */
  const proceed = useCallback(() => {
    const finish = finishing.current;
    finishing.current = undefined;
    if (!finish) return;
    setWait(undefined);
    finish();
  }, []);

  /** Back after a failure. */
  const dismiss = useCallback(() => {
    setWait(undefined);
    last.current?.back?.();
  }, []);

  /** A wait that is stuck on the wallet: the Player leaves it; nothing is claimed, and a late answer changes nothing. */
  const leave = useCallback(() => {
    generation.current++;
    flying.current = false;
    setWait(undefined);
  }, []);

  const done = wait?.state.phase === "done";
  useEffect(() => {
    if (!done) return;
    const t = setTimeout(proceed, RESULT_HOLD_MS);
    return () => clearTimeout(t);
  }, [done, proceed]);

  return { wait, begin, retry, proceed, dismiss, leave };
}

/** The dots as words, for tests and logs: "done now todo". */
export const dotsText = (wait: ActionWait | undefined): string => (wait ? runDots(wait.state).join(" ") : "");

/** The wallet, reporting to the wait while it is being asked to sign: the hint "Approve in your wallet" shows only then. */
export function watchApproval(wallet: AppWallet, report: Report): AppWallet {
  return {
    name: wallet.name,
    address: wallet.address,
    signTransaction: async (bytes) => {
      report.approving(true);
      try {
        return await wallet.signTransaction(bytes);
      } finally {
        report.approving(false);
      }
    },
  };
}
