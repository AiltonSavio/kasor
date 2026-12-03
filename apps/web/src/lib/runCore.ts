// One run at a time behind a wait. Leaving, or the wallet changing account, ends the run at once:
// its late result is dropped and its guarded wallet signs nothing more. Stopping aborts the run's
// signal but keeps the run, so the work decides what a stop means. No React: `useActionRun`
// stands on it.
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

type Flight = { account?: string; abort: AbortController; endedBy?: RunLeft | WalletChanged };

export function createRunCore() {
  let generation = 0;
  let flying: Flight | undefined;

  const endRun = (reason: RunLeft | WalletChanged) => {
    generation++;
    if (flying) {
      flying.endedBy = reason;
      flying.abort.abort(reason);
    }
    flying = undefined;
  };

  return {
    async begin<T>(work: (run: Run) => Promise<T>, bound: { account?: string } = {}): Promise<RunOutcome<T>> {
      if (flying) return { kind: "busy" };
      const flight: Flight = { account: bound.account, abort: new AbortController() };
      flying = flight;
      const mine = ++generation;
      const current = () => generation === mine;
      const { signal } = flight.abort;
      const endedOutcome = (): RunOutcome<T> =>
        flight.endedBy instanceof WalletChanged ? { kind: "wallet-changed" } : { kind: "left" };
      const run: Run = {
        current,
        signal,
        guard: (wallet, approving = () => {}) =>
          guarded(wallet, approving, () => flight.endedBy ?? (signal.aborted ? signal.reason : undefined)),
      };
      try {
        const value = await work(run);
        return current() ? { kind: "done", value } : endedOutcome();
      } catch (error) {
        if (!current()) return endedOutcome();
        return signal.aborted ? { kind: "stopped" } : { kind: "failed", error };
      } finally {
        if (current()) flying = undefined;
      }
    },

    leave() {
      endRun(new RunLeft());
    },

    stop() {
      flying?.abort.abort();
    },

    account(address: string | undefined) {
      if (flying?.account !== undefined && flying.account !== address) endRun(new WalletChanged());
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
