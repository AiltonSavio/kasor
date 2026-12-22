export async function register() {
  if (process.env.NEXT_RUNTIME !== "nodejs") return;
  const { startPurchases, stopPurchases, purchases } = await import("@/server/purchases/runtime");
  await startPurchases();
  const { watchSaleAllowance } = await import("@/server/saleAllowanceRuntime");
  const { startReferrals, referralStore } = await import("@/server/referrals/runtime");
  const { startSplitRunner } = await import("@/server/packSplit/runtime");
  watchSaleAllowance();
  startReferrals();
  await startSplitRunner();
  const { startFundedRooms } = await import("@/server/rooms/funded");
  await startFundedRooms();
  const social =
    process.env.SOCIAL_DB_FILE && process.env.KASOR_MODE !== "held"
      ? await import("@/server/social/runtime")
      : undefined;
  social?.startSocial();
  const mode = process.env.KASOR_MODE;
  // Only the enabled live origin is told where the bots' settings are; held and trial servers never call a platform.
  const stopBots = mode === "enabled" ? (await import("@/server/channels/runtime")).startBots() : undefined;
  if (mode) {
    const { checkoutRoutes, closeCheckout } = await import("@/server/checkout/runtime");
    const { drainCycles } = await import("@/server/originWork");
    const referrals = referralStore();
    if ("paused" in purchases("read") || "off" in checkoutRoutes() || !referrals)
      throw new Error("Origin records unavailable");
    const shutdown = Symbol.for("kasor.shutdown");
    (globalThis as unknown as { [shutdown]: (requests: Promise<void>) => Promise<void> })[shutdown] = async (
      requests,
    ) => {
      stopBots?.();
      social?.abortSocial();
      try {
        await Promise.all([requests, drainCycles()]);
        social?.stopSocial();
      } finally {
        try {
          closeCheckout();
          referrals.close();
        } finally {
          stopPurchases();
        }
      }
    };
    console.log(
      JSON.stringify({
        msg: mode === "enabled" ? "origin-enabled" : "origin-held",
        commit: process.env.KASOR_COMMIT,
      }),
    );
  }
}
