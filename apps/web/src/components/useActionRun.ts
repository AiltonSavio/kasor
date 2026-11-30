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
  /** False once the Player has left this wait: nothing more may be sent or shown for it. */
  current: () => boolean;
};

/** Thrown at the gap between wallet and chain when the run was left meanwhile: the signed bytes are dropped, nothing is sent. */
export class RunLeft extends Error {
  constructor() {
    super("The Player left this wait before the transaction was sent.");
    this.name = "RunLeft";
  }
}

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
  /** The Player left a wait that never settled: put the screen back to idle (buttons enabled, no pending state). */
  onLeave?: () => void;
  /** The one sentence for a failure; defaults to the app's own. */
  describe?: (e: unknown) => string;
};

export type ActionWait = {
  state: RunState;
  amount: string;
  walletName: string;
  /** Whether Try again is offered after a failure. */
  retry: boolean;
};

/** Keep the confirmed signature for the lifetime of this action. A retry after confirmation only reads the payout. */
export function withConfirmedPayout(
  send: (report: Report) => Promise<string>,
  read: (signature: string, report: Report) => Promise<boolean>,
): RunStart["work"] {
  let signature: string | undefined;
  return async (report) => {
    signature ??= await send(report);
    report.step(1);
    try {
      if (await read(signature, report)) return;
    } catch {
      // A failed RPC read has the same recovery as a transaction whose metadata is not available yet.
    }
    throw new PayoutUnread("Try again to check the payout.");
  };
}

class PayoutUnread extends Error {}

/** One run at a time: a second tap while a run is under way, or Try again pressed twice, starts nothing more. */
export function useActionRun() {
  const [wait, setWait] = useState<ActionWait>();
  const flying = useRef(false);
  const last = useRef<RunStart>(undefined);
  const finishing = useRef<(() => void) | undefined>(undefined);
  // each run has a number; leaving a wait that never settles moves it on, so that run's late answers change nothing
  const generation = useRef(0);

  const begin = useCallback(async (run: RunStart) => {
    if (flying.current) return;
    flying.current = true;
    last.current = run;
    let at = 0;
    const mine = ++generation.current;
    const current = () => generation.current === mine;
    setWait({ state: startRun(run.run), amount: run.amount, walletName: run.walletName, retry: true });
    const apply = (event: Parameters<typeof runReduce>[1]) =>
      current() && setWait((w) => (w ? { ...w, state: runReduce(w.state, event) } : w));
    try {
      await run.work({
        step: (i) => {
          if (!current()) return;
          at = Math.max(at, i);
          apply({ type: "progress", step: i, approving: false });
        },
        approving: (on) => apply({ type: "progress", step: at, approving: on }),
        current,
        amount: (text) => current() && setWait((w) => (w ? { ...w, amount: text } : w)),
      });
      if (!current()) return;
      finishing.current = run.finish;
      apply({ type: "done" });
    } catch (e) {
      if (!current()) return;
      const stopped = e instanceof RunStopped;
      const unsure = e instanceof SendMaybeLanded;
      const payoutUnread = e instanceof PayoutUnread;
      const message = stopped || payoutUnread ? e.message : (run.describe ?? describeError)(e);
      setWait((w) =>
        w
          ? {
              ...w,
              state: runReduce(w.state, { type: "failed", message, unsure, payoutUnread }),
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
    last.current?.onLeave?.();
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

/**
 * The wallet, watched: `approving(true)` while it is asked to sign, `approving(false)` the moment the signature is back (before
 * anything is sent), and, if the run was left meanwhile, the signed bytes are dropped by throwing `RunLeft`, so the caller never
 * reaches its send.
 */
export function guardWallet(
  wallet: AppWallet,
  watch: { approving: (on: boolean) => void; current: () => boolean },
): AppWallet {
  return {
    name: wallet.name,
    address: wallet.address,
    signTransaction: async (bytes) => {
      if (!watch.current()) throw new RunLeft();
      watch.approving(true);
      let signed: Uint8Array;
      try {
        signed = await wallet.signTransaction(bytes);
      } finally {
        watch.approving(false);
      }
      if (!watch.current()) throw new RunLeft();
      return signed;
    },
  };
}

/** The wallet of a single-action run: see `guardWallet`. */
export const watchApproval = (wallet: AppWallet, report: Report): AppWallet => guardWallet(wallet, report);
