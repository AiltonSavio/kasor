import { NETWORK, type Network, serverRpcUrl } from "@/lib/config";
import { purchaseStore } from "@/server/purchases/runtime";
import { cycle } from "../originWork";
import { chainReaders, purchaseReader } from "./live";
import { reconcileReferrals } from "./reconcile";
import { openReferralStore, type ReferralStore } from "./store";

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

export function startReferrals(): void {
  const store = referralStore();
  const held = slot[KEY];
  if (!store || !held || held.timer) return;
  const readers = { readPurchases: purchaseReader(purchaseStore), ...chainReaders(serverRpcUrl()) };
  if (process.env.KASOR_MODE === "held") return;
  let busy = false;
  held.timer = setInterval(() => {
    if (busy) return;
    busy = true;
    cycle(() =>
      reconcileReferrals({ store, ...readers })
        .then(({ credited, dropped }) => {
          if (credited || dropped)
            console.log(JSON.stringify({ level: "info", msg: "referrals", credited, dropped }));
        })
        .catch((error) =>
          console.error(JSON.stringify({ level: "error", msg: "referrals-lane", error: String(error) })),
        )
        .finally(() => {
          busy = false;
        }),
    );
  }, RECONCILE_EVERY_MS);
}
