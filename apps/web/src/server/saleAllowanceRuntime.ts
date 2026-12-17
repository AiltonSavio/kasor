import { NETWORK, serverRpcUrl } from "@/lib/config";
import { CC_POLICY } from "@/lib/saleSwap";
import { cycle } from "./originWork";
import { jsonRpc } from "./purchases/clients";
import { alertTo } from "./purchases/runtime";
import {
  alertBelow,
  BUYBACK_ACCOUNT,
  buybackAccountReader,
  type SaleAllowance,
  saleAllowance,
} from "./saleAllowance";

const WATCH_EVERY_MS = 10 * 60_000;
const KEY = Symbol.for("kasor.saleAllowance");
const slot = globalThis as unknown as { [KEY]?: { allowance: SaleAllowance; watching?: boolean } };

/** This server's one reading of the buyback's allowance, shared by the Card prices it hands out and the sales it builds. */
export function runningSaleAllowance(env: NodeJS.ProcessEnv = process.env): SaleAllowance {
  if (!slot[KEY]) {
    const account = BUYBACK_ACCOUNT[NETWORK];
    slot[KEY] = {
      allowance: saleAllowance({
        network: NETWORK,
        account,
        policy: CC_POLICY,
        alertBelow: alertBelow(env),
        now: Date.now,
        read: buybackAccountReader(jsonRpc(env.PURCHASE_RPC_URL ?? serverRpcUrl()), account),
        alert: alertTo("sale"),
      }),
    };
  }
  return slot[KEY].allowance;
}

/** On the server that sells Packs, the allowance is read every ten minutes, so its alert waits for no visitor. */
export function watchSaleAllowance(env: NodeJS.ProcessEnv = process.env): void {
  if (!env.PURCHASE_DB_FILE) return;
  const allowance = runningSaleAllowance(env);
  const running = slot[KEY];
  if (!running || running.watching || env.KASOR_MODE === "held") return;
  running.watching = true;
  cycle(() => allowance.current());
  setInterval(() => cycle(() => allowance.current()), WATCH_EVERY_MS).unref();
}
