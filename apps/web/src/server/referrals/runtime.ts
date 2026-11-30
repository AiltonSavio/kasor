// The one handle on this server's referral file (ticket 43), kept on `globalThis` so a reload in development reuses it.
// Without REFERRAL_DB_FILE no code is bound: the sale and the borrow go on as before.
import { NETWORK, type Network } from "@/lib/config";
import { openReferralStore, type ReferralStore } from "./store";

const KEY = Symbol.for("kasor.referrals");
const slot = globalThis as unknown as { [KEY]?: { store: ReferralStore | undefined } };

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
