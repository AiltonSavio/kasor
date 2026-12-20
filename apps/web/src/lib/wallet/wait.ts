import { MOBILE_WALLET_NAME } from "./names";
import type { AppWallet } from "./types";

export const APPROVAL_UNANSWERED =
  "Your wallet did not answer. Nothing was sent from this page. Check your wallet's recent activity before trying again.";

/** The wallet gave no answer in time. The page sends only what a wallet hands back, so nothing was sent. */
export class ApprovalUnanswered extends Error {
  constructor() {
    super(APPROVAL_UNANSWERED);
    this.name = "ApprovalUnanswered";
  }
}

/**
 * How long one approval is waited for. `wholeMs` is past the life of any transaction's blockhash, so a later signature
 * could not be sent anyway. `afterReturnMs` runs once the buyer is back on the tab from a wallet that is another app.
 */
export const APPROVAL_WAIT = { wholeMs: 180_000, afterReturnMs: 20_000 };

type Tab = { hidden: () => boolean; watch: (changed: () => void) => () => void };

const browserTab: Tab = {
  hidden: () => document.visibilityState === "hidden",
  watch(changed) {
    document.addEventListener("visibilitychange", changed);
    return () => document.removeEventListener("visibilitychange", changed);
  },
};

/**
 * One wallet approval that always ends: with the wallet's answer, or with `ApprovalUnanswered`. A wallet that is another
 * app (`awayApp`) is given up on soon after the buyer is back on the tab without its answer, and the wait starts over
 * if she goes to it again. An answer that comes after the wait ended is dropped, never passed on.
 */
export function awaitApproval<T>(
  ask: () => Promise<T>,
  { awayApp, tab = browserTab, signal }: { awayApp: boolean; tab?: Tab; signal?: AbortSignal },
): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    if (signal?.aborted) {
      reject(new Error(NOT_CURRENT));
      return;
    }
    let back: ReturnType<typeof setTimeout> | undefined;
    let away = tab.hidden();
    const onAbort = () => {
      end();
      reject(new Error(NOT_CURRENT));
    };
    const end = () => {
      clearTimeout(whole);
      clearTimeout(back);
      stop();
      signal?.removeEventListener("abort", onAbort);
    };
    const giveUp = () => {
      end();
      reject(new ApprovalUnanswered());
    };
    const whole = setTimeout(giveUp, APPROVAL_WAIT.wholeMs);
    signal?.addEventListener("abort", onAbort, { once: true });
    const stop = tab.watch(() => {
      clearTimeout(back);
      if (tab.hidden()) away = true;
      else if (away && awayApp) back = setTimeout(giveUp, APPROVAL_WAIT.afterReturnMs);
    });
    // Asked in this same turn: a wallet may open its prompt only from the tap that led here.
    let asked: Promise<T>;
    try {
      asked = ask();
    } catch (error) {
      end();
      reject(error);
      return;
    }
    asked.then(
      (answer) => {
        end();
        resolve(answer);
      },
      (error) => {
        end();
        reject(error);
      },
    );
  });
}

export const NOT_CURRENT = "Reconnect the original wallet to continue.";

/**
 * The wallet with every approval, of a transaction or of a message, bounded by `awaitApproval`. An answer that comes
 * once the wallet no longer has this account connected is dropped.
 */
export function answering<W extends AppWallet>(wallet: W, signal?: AbortSignal): W {
  const awayApp = wallet.name === MOBILE_WALLET_NAME;
  const sign = wallet.signMessage;
  const asked = async (ask: () => Promise<Uint8Array>) => {
    const controller = new AbortController();
    const abort = () => controller.abort();
    if (signal?.aborted || wallet.isCurrent?.() === false) controller.abort();
    signal?.addEventListener("abort", abort, { once: true });
    const off = wallet.onLeave?.(abort);
    try {
      const answer = await awaitApproval(ask, { awayApp, signal: controller.signal });
      if (wallet.isCurrent?.() === false) throw new Error(NOT_CURRENT);
      return answer;
    } finally {
      off?.();
      signal?.removeEventListener("abort", abort);
    }
  };
  return {
    ...wallet,
    signTransaction: (transaction: Uint8Array) => asked(() => wallet.signTransaction(transaction)),
    signMessage: sign && ((message: Uint8Array) => asked(() => sign.call(wallet, message))),
  };
}
