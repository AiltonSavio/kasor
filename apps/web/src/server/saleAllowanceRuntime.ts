import { NETWORK, serverRpcUrl } from "@/lib/config";
import { CC_POLICY } from "@/lib/saleSwap";
import { jsonRpc } from "./purchases/clients";
import { alertTo } from "./purchases/runtime";
import {
  allowanceFloor,
  CC_TREASURY,
  type SaleAllowance,
  saleAllowance,
  treasuryReader,
} from "./saleAllowance";

const WATCH_EVERY_MS = 10 * 60_000;
const KEY = Symbol.for("kasor.saleAllowance");
const slot = globalThis as unknown as { [KEY]?: { allowance: SaleAllowance; watching?: boolean } };

/** This server's one reading of the buyback's allowance, shared by the Card prices it hands out and the sales it builds. */
export function runningSaleAllowance(env: NodeJS.ProcessEnv = process.env): SaleAllowance {
  if (!slot[KEY]) {
    const rpc = jsonRpc(env.PURCHASE_RPC_URL ?? serverRpcUrl());
    const treasury = CC_TREASURY[NETWORK];
    slot[KEY] = {
      allowance: saleAllowance({
        network: NETWORK,
        treasury,
        policy: CC_POLICY,
        floor: allowanceFloor(env),
        now: Date.now,
        read: treasuryReader(rpc, treasury),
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
  if (!running || running.watching) return;
  running.watching = true;
  void allowance.current();
  setInterval(() => void allowance.current(), WATCH_EVERY_MS).unref();
}
