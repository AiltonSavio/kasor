// One run at a time behind a wait. Leaving, or the wallet changing account, ends the run at once:
// its late result is dropped and its guarded wallet signs nothing more. Stopping aborts the run's
// signal but keeps the run, so the work decides what a stop means. No React: `useActionRun` and
// the Borrow session both stand on it.
import type { AppWallet } from "./wallet/types";

export class RunLeft extends Error {
  constructor() {
    super("The Player left this wait before the transaction was sent.");
    this.name = "RunLeft";
  }
}

export class WalletChanged extends Error {
  constructor() {
    super("The wallet changed account before the transaction was sent.");
    this.name = "WalletChanged";
  }
}

export type Run = {
  current: () => boolean;
  signal: AbortSignal;
  guard: (wallet: AppWallet, approving?: (on: boolean) => void) => AppWallet;
};

export type RunOutcome<T> =
  | { kind: "done"; value: T }
  | { kind: "failed"; error: unknown }
  | { kind: "stopped" }
  | { kind: "left" }
  | { kind: "wallet-changed" }
  | { kind: "busy" };

export function createRunCore() {
  let generation = 0;
  let flying: { account?: string; stop: AbortController } | undefined;

  const end = (reason: Error) => {
    generation++;
    flying?.stop.abort(reason);
    flying = undefined;
  };

  return {
    async begin<T>(work: (run: Run) => Promise<T>, bound: { account?: string } = {}): Promise<RunOutcome<T>> {
      if (flying) return { kind: "busy" };
      const stop = new AbortController();
      flying = { account: bound.account, stop };
      const mine = ++generation;
      const current = () => generation === mine;
      const ended = (): RunOutcome<T> =>
        stop.signal.reason instanceof WalletChanged ? { kind: "wallet-changed" } : { kind: "left" };
      const run: Run = {
        current,
        signal: stop.signal,
        guard: (wallet, approving = () => {}) =>
          guarded(wallet, approving, () => (stop.signal.aborted ? stop.signal.reason : undefined)),
      };
      try {
        const value = await work(run);
        return current() ? { kind: "done", value } : ended();
      } catch (error) {
        if (!current()) return ended();
        return stop.signal.aborted ? { kind: "stopped" } : { kind: "failed", error };
      } finally {
        if (current()) flying = undefined;
      }
    },

    leave() {
      end(new RunLeft());
    },

    stop() {
      flying?.stop.abort();
    },

    account(address: string | undefined) {
      if (flying?.account !== undefined && flying.account !== address) end(new WalletChanged());
    },
  };
}

export function guardWallet(
  wallet: AppWallet,
  watch: { approving: (on: boolean) => void; current: () => boolean },
): AppWallet {
  return guarded(wallet, watch.approving, () => (watch.current() ? undefined : new RunLeft()));
}

function guarded(wallet: AppWallet, approving: (on: boolean) => void, refusal: () => unknown): AppWallet {
  const check = () => {
    const refused = refusal();
    if (refused !== undefined) throw refused;
  };
  return {
    name: wallet.name,
    address: wallet.address,
    signTransaction: async (bytes) => {
      check();
      approving(true);
      let signed: Uint8Array;
      try {
        signed = await wallet.signTransaction(bytes);
      } finally {
        approving(false);
      }
      check();
      return signed;
    },
  };
}
