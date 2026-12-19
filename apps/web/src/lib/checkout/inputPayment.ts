import { type AttemptChain, resolveAttempt } from "@kasor/sdk";
import { NETWORK } from "../config";

type InputAttempt = { signature: string; lastValidBlockHeight: bigint };
type StoragePort = Pick<Storage, "getItem" | "setItem" | "removeItem">;
/** Another swap is recorded and may still land: no swap is sent beside it. */
const UNSETTLED = "Check the previous swap before paying.";

/** Keep the signature before sending. A missing response never means another swap is needed. */
export function inputPayment(id: string, storage: StoragePort = localStorage) {
  const key = `kasor:checkout-input:${NETWORK}:${id}`;
  const finish = (signature: string, landed: boolean) => {
    const raw = storage.getItem(key);
    if (!raw || JSON.parse(raw).signature !== signature) return;
    if (landed) storage.setItem(key, JSON.stringify({ signature, landed }));
    else storage.removeItem(key);
  };
  return {
    start({ signature, lastValidBlockHeight }: InputAttempt) {
      if (storage.getItem(key)) throw new Error(UNSETTLED);
      storage.setItem(key, JSON.stringify({ signature, lastValidBlockHeight: String(lastValidBlockHeight) }));
    },
    finish,
    /** A swap that landed is behind the buyer once a fresh balance is short again: the next swap may be recorded. */
    forgetLanded() {
      const raw = storage.getItem(key);
      if (raw && JSON.parse(raw).landed) storage.removeItem(key);
    },
    async read(chain: AttemptChain): Promise<"unpaid" | "pending" | "swapped"> {
      const raw = storage.getItem(key);
      if (!raw) return "unpaid";
      const saved = JSON.parse(raw);
      if (saved.landed) return "swapped";
      const { outcome } = await resolveAttempt(
        {
          signature: saved.signature,
          lastValidBlockHeight: BigInt(saved.lastValidBlockHeight),
        },
        chain,
      );
      if (outcome === "unknown") return "pending";
      finish(saved.signature, outcome === "landed");
      return outcome === "landed" ? "swapped" : "unpaid";
    },
  };
}

/**
 * The swap a wallet last sent from any checkout on this device, kept until the chain says how it ended: a second tab or
 * a new checkout offers no other swap while this one may still land.
 */
export function walletSwap(wallet: string, storage: StoragePort = localStorage) {
  const key = `kasor:swap-sent:${NETWORK}:${wallet}`;
  const finish = (signature: string) => {
    const raw = storage.getItem(key);
    if (raw && JSON.parse(raw).signature === signature) storage.removeItem(key);
  };
  return {
    /** Two tabs may both have offered a swap: the one that records first is sent, the other is refused. */
    start({ signature, lastValidBlockHeight }: InputAttempt) {
      const raw = storage.getItem(key);
      if (raw && JSON.parse(raw).signature !== signature) throw new Error(UNSETTLED);
      storage.setItem(key, JSON.stringify({ signature, lastValidBlockHeight: String(lastValidBlockHeight) }));
    },
    finish,
    async pending(chain: AttemptChain): Promise<boolean> {
      const raw = storage.getItem(key);
      if (!raw) return false;
      const saved = JSON.parse(raw);
      const { outcome } = await resolveAttempt(
        { signature: saved.signature, lastValidBlockHeight: BigInt(saved.lastValidBlockHeight) },
        chain,
      );
      if (outcome === "unknown") return true;
      finish(saved.signature);
      return false;
    },
  };
}
