import { CC_API, NETWORK } from "@/lib/config";
import { checkoutRoutes } from "@/server/checkout/runtime";
import { bindRip } from "@/server/referrals/bind";
import { referralStore } from "@/server/referrals/runtime";
import { runningSaleAllowance } from "@/server/saleAllowanceRuntime";
import { createPackRoutes } from "./routes";
import { purchases, startPurchases } from "./runtime";

const KEY = Symbol.for("kasor.packRoutes");
const slot = globalThis as unknown as { [KEY]?: ReturnType<typeof createPackRoutes> };

export async function packRoutes() {
  await startPurchases();
  slot[KEY] ??= createPackRoutes({
    network: NETWORK,
    ccApi: CC_API,
    purchases,
    salePaused: (price) => runningSaleAllowance().pauses(price),
    bindReferral: (input) => bindRip(referralStore(), input),
    checkout: () => {
      const running = checkoutRoutes();
      return "routes" in running ? running.routes : undefined;
    },
  });
  return slot[KEY];
}
