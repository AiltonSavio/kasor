import { setTimeout as pause } from "node:timers/promises";
import { address } from "@solana/kit";
import { NETWORKS } from "@/lib/config";
import { collectorCrypt } from "../purchases/clients";
import { readOpenAnswer } from "../purchases/service";
import { vaultApi } from "../vaultApi";
import type { Order, RoomRunnerDeps } from "./runner";

export function roomVault(fetchFn: typeof fetch = fetch, timeout = 20000): RoomRunnerDeps["vault"] {
  const api = vaultApi({
    network: "devnet",
    api: NETWORKS.devnet.ccApi,
    partnerKey: async () => undefined,
    fetchFn,
  });
  const cc = collectorCrypt((path, init) => api(path, { ...init, signal: AbortSignal.timeout(timeout) }));
  const opened = new Set<string>();
  return {
    async generatePack(slot, code) {
      const { status, body } = await cc.generatePack(slot, code);
      const o = body as Partial<Order> | null;
      if (
        status !== 200 ||
        typeof o?.transaction !== "string" ||
        typeof o.memo !== "string" ||
        typeof o.payMemo !== "string" ||
        !o.payMemo.startsWith(`${o.memo}:open:`)
      )
        throw Error(`Invalid generatePack reply (${status})`);
      return { transaction: o.transaction, memo: o.memo, payMemo: o.payMemo };
    },
    async generationStatus() {
      return "unknown";
    },
    async openingStatus(memo) {
      return opened.has(memo) ? "opened" : "unknown";
    },
    async openPack(memo) {
      for (let n = 0; n < 20; n++) {
        const { status, body } = await cc.openPack(memo);
        const result = readOpenAnswer(status, body);
        if (result.kind === "card") {
          opened.add(memo);
          return { card: address(result.card.address), signature: result.card.openSignature };
        }
        if (result.kind !== "waiting") throw Error(`Unconfirmed openPack reply (${status})`);
        await pause(1500);
      }
      throw Error("Vault still waiting for payment webhook");
    },
  };
}
