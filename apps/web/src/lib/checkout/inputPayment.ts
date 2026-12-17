import { type AttemptChain, resolveAttempt } from "@kasor/sdk";
import { NETWORK } from "../config";

type InputAttempt = { signature: string; lastValidBlockHeight: bigint };
type StoragePort = Pick<Storage, "getItem" | "setItem" | "removeItem">;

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
      if (storage.getItem(key)) throw new Error("Check the previous swap before paying.");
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
