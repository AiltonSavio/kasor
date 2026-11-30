// The one handle on this server's referral file (ticket 43), kept on `globalThis` so a reload in development reuses it,
// and the lane that credits what completed. Without REFERRAL_DB_FILE no code is bound: the sale and the borrow go on as before.
import { NETWORK, type Network, serverRpcUrl } from "@/lib/config";
import { purchaseStore } from "@/server/purchases/runtime";
import { chainReaders, purchaseReader } from "./live";
import { reconcileReferrals } from "./reconcile";
import { openReferralStore, type ReferralStore } from "./store";

/** How often bound referrals are checked against the purchase file and the chain. */
export const RECONCILE_EVERY_MS = 2 * 60_000;

const KEY = Symbol.for("kasor.referrals");
const slot = globalThis as unknown as {
  [KEY]?: { store: ReferralStore | undefined; timer?: ReturnType<typeof setInterval> };
};

export function referralStore(env: NodeJS.ProcessEnv = process.env): ReferralStore | undefined {
  const held = slot[KEY];
  if (held) return held.store;
  let store: ReferralStore | undefined;
  const file = env.REFERRAL_DB_FILE;
  if (file) {
    try {
      store = openReferralStore({ file, network: NETWORK as Network });
    } catch (error) {
      console.error(JSON.stringify({ level: "error", msg: "referrals-off", error: String(error) }));
    }
  }
  slot[KEY] = { store };
  return store;
}

/** Called once when the Node server starts, after the purchase service: credits completed referrals every two minutes. */
export function startReferrals(): void {
  const store = referralStore();
  const held = slot[KEY];
  if (!store || !held || held.timer) return;
  const readers = { readPurchases: purchaseReader(purchaseStore), ...chainReaders(serverRpcUrl()) };
  let busy = false;
  held.timer = setInterval(() => {
    if (busy) return;
    busy = true;
    void reconcileReferrals({ store, ...readers })
      .then(({ credited, dropped }) => {
        if (credited || dropped)
          console.log(JSON.stringify({ level: "info", msg: "referrals", credited, dropped }));
      })
      .catch((error) =>
        console.error(JSON.stringify({ level: "error", msg: "referrals-lane", error: String(error) })),
      )
      .finally(() => {
        busy = false;
      });
  }, RECONCILE_EVERY_MS);
}
