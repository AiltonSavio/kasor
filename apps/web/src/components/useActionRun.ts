"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { describeError } from "@/lib/errorWords";
import { SendMaybeLanded } from "@/lib/rpcRetry";
import { createRunCore, guardWallet, RunLeft } from "@/lib/runCore";
import { type RunKind, type RunState, runDots, runReduce, startRun } from "@/lib/runWait";
import type { AppWallet } from "@/lib/wallet/types";

export { guardWallet, RunLeft };

export const RESULT_HOLD_MS = 5_000;

export type Report = {
  step: (i: number) => void;
  approving: (on: boolean) => void;
  amount: (text: string) => void;
  current: () => boolean;
};

export class RunStopped extends Error {}

export type RunStart = {
  run: RunKind;
  amount: string;
  walletName: string;
  work: (report: Report) => Promise<void>;
  finish: () => void;
  back?: () => void;
  onLeave?: () => void;
  describe?: (e: unknown) => string;
};

export type ActionWait = {
  state: RunState;
  amount: string;
  walletName: string;
  retry: boolean;
};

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
    } catch {}
    throw new PayoutUnread("Try again to check the payout.");
  };
}

class PayoutUnread extends Error {}

export function useActionRun() {
  const [wait, setWait] = useState<ActionWait>();
  const [core] = useState(createRunCore);
  const last = useRef<RunStart>(undefined);
  const finishing = useRef<(() => void) | undefined>(undefined);

  const begin = useCallback(
    async (run: RunStart) => {
      let current = () => false;
      const apply = (event: Parameters<typeof runReduce>[1]) =>
        current() && setWait((w) => (w ? { ...w, state: runReduce(w.state, event) } : w));
      const outcome = await core.begin(async (inFlight) => {
        current = inFlight.current;
        last.current = run;
        let at = 0;
        setWait({ state: startRun(run.run), amount: run.amount, walletName: run.walletName, retry: true });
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
      });
      if (!current()) return;
      if (outcome.kind === "done") {
        finishing.current = run.finish;
        apply({ type: "done" });
        return;
      }
      if (outcome.kind !== "failed") return;
      const e = outcome.error;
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
    },
    [core],
  );

  const retry = useCallback(() => {
    if (last.current) void begin(last.current);
  }, [begin]);

  const proceed = useCallback(() => {
    const finish = finishing.current;
    finishing.current = undefined;
    if (!finish) return;
    setWait(undefined);
    finish();
  }, []);

  const dismiss = useCallback(() => {
    setWait(undefined);
    last.current?.back?.();
  }, []);

  const leave = useCallback(() => {
    core.leave();
    last.current?.onLeave?.();
    setWait(undefined);
  }, [core]);

  const done = wait?.state.phase === "done";
  useEffect(() => {
    if (!done) return;
    const t = setTimeout(proceed, RESULT_HOLD_MS);
    return () => clearTimeout(t);
  }, [done, proceed]);

  return { wait, begin, retry, proceed, dismiss, leave };
}

export const dotsText = (wait: ActionWait | undefined): string => (wait ? runDots(wait.state).join(" ") : "");

export const watchApproval = (wallet: AppWallet, report: Report): AppWallet => guardWallet(wallet, report);
