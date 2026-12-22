import { address } from "@solana/kit";
import { collectorCrypt } from "../purchases/clients";
import { readOpenAnswer } from "../purchases/service";
import { type VaultApi, vaultApi } from "../vaultApi";
import type { Order, RoomRunnerDeps } from "./runner";

export function roomVault(
  api: VaultApi = vaultApi(),
  timeout = 20000,
): Omit<RoomRunnerDeps["vault"], "signedPrice"> {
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
      // A memo opens one Pack, so an opening whose answer was lost is asked for again, as a Pack bought alone is.
      return opened.has(memo) ? "opened" : "absent";
    },
    async openPack(memo) {
      const { status, body } = await cc.openPack(memo);
      const result = readOpenAnswer(status, body);
      if (result.kind === "card") {
        opened.add(memo);
        const { address: card, openSignature: signature, name, imageUrl, rarity, insuredValue } = result.card;
        return {
          card: address(card),
          signature,
          name,
          ...(imageUrl ? { image: imageUrl } : {}),
          ...(rarity ? { rarity } : {}),
          ...(insuredValue === undefined ? {} : { cents: Math.round(insuredValue * 100) }),
        };
      }
      if (result.kind === "waiting" && status >= 200 && status < 300)
        throw Object.assign(new Error("Vault is waiting for the payment webhook"), {
          name: "PackPaymentNotSeen",
        });
      throw Error(`Unconfirmed openPack reply (${status})`);
    },
  };
}
