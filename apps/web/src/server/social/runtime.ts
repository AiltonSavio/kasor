import { NET, NETWORK } from "@/lib/config";
import { checkoutRecords } from "../checkout/runtime";
import { cardRecord } from "../purchases/clients";
import { alertTo, BACKUP_EVERY_MS, backupNow, every, purchaseStore } from "../purchases/runtime";
import { recorder } from "./recorder";
import { openSocial, type SocialStore } from "./store";

const key = Symbol.for("kasor.social");
type Running = { controller: AbortController; store: SocialStore; timers: ReturnType<typeof setInterval>[] };
const slot = globalThis as unknown as { [key]?: Running | null };
export const socialStore = () => slot[key]?.store;

export function startSocial(env: NodeJS.ProcessEnv = process.env) {
  const file = env.SOCIAL_DB_FILE;
  if (!file || env.KASOR_MODE === "held" || slot[key] !== undefined) return;
  const alert = alertTo("social");
  try {
    launch(file, env, alert);
  } catch (error) {
    stopSocial();
    slot[key] = null;
    alert("startup-failed", { error: String(error) });
  }
}
function launch(file: string, env: NodeJS.ProcessEnv, alert: ReturnType<typeof alertTo>) {
  const purchases = purchaseStore();
  const checkout = checkoutRecords();
  if (!purchases || !checkout?.store)
    throw new Error("Social recording requires purchase and checkout records");
  const store = openSocial({
    file,
    network: NETWORK,
    secret: env.SOCIAL_ID_SECRET ?? "",
    now: Date.now(),
  });
  const controller = new AbortController();
  const running: Running = { controller, store, timers: [] };
  slot[key] = running;

  const read = cardRecord(NET.marketApi);
  const tick = recorder({
    social: store,
    purchases,
    binding: checkout.store.purchaseBinding,
    owner: checkout.community?.recordedOwner ?? (() => undefined),
    signal: controller.signal,
    card: async (address) => {
      const { status, body } = await read(address, controller.signal);
      return status === 200 ? body : null;
    },
    alert,
    now: Date.now,
  });
  every(running, "pulls", 2000, tick, alert);
  const dir = env.PURCHASE_BACKUP_DIR;
  if (dir) {
    const backup = () => {
      try {
        backupNow(store, dir, Date.now(), "pulls");
      } catch (error) {
        alert("backup-failed", { error: String(error) });
      }
    };
    backup();
    every(running, "social-backup", BACKUP_EVERY_MS, async () => backup(), alert);
  }
}

export function abortSocial() {
  const running = slot[key];
  if (!running) return;
  for (const timer of running.timers) clearInterval(timer);
  running.controller.abort();
}

export function stopSocial() {
  abortSocial();
  const running = slot[key];
  delete slot[key];
  if (!running) return;
  running.store.close();
}
