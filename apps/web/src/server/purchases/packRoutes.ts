// The pack routes of this server, made once: the route files under `app/api` only call into it.
import { CC_API, NETWORK } from "@/lib/config";
import { bindRip } from "@/server/referrals/bind";
import { referralStore } from "@/server/referrals/runtime";
import { createPackRoutes } from "./routes";
import { purchases, startPurchases } from "./runtime";

const KEY = Symbol.for("kasor.packRoutes");
const slot = globalThis as unknown as { [KEY]?: ReturnType<typeof createPackRoutes> };

/**
 * The routes, with the purchase service started. `instrumentation.ts` starts it when the server boots; this covers a
 * request that arrives first.
 */
export async function packRoutes() {
  await startPurchases();
  slot[KEY] ??= createPackRoutes({
    network: NETWORK,
    ccApi: CC_API,
    purchases,
    bindReferral: (input) => bindRip(referralStore(), input),
  });
  return slot[KEY];
}
