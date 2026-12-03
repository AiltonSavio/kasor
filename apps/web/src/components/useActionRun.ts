"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { describeError } from "@/lib/flow";
import { SendMaybeLanded } from "@/lib/rpcRetry";
import { type RunKind, type RunState, runDots, runReduce, startRun } from "@/lib/runWait";
import type { AppWallet } from "@/lib/wallet/types";

export const RESULT_HOLD_MS = 1_500;

export type Report = {
  step: (i: number) => void;
  approving: (on: boolean) => void;
  amount: (text: string) => void;
  current: () => boolean;
};

export class RunLeft extends Error {
  constructor() {
    super("The Player left this wait before the transaction was sent.");
    this.name = "RunLeft";
  }
}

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
  const flying = useRef(false);
  const last = useRef<RunStart>(undefined);
  const finishing = useRef<(() => void) | undefined>(undefined);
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

export const dotsText = (wait: ActionWait | undefined): string => (wait ? runDots(wait.state).join(" ") : "");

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

export const watchApproval = (wallet: AppWallet, report: Report): AppWallet => guardWallet(wallet, report);
