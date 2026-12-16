export async function register() {
  if (process.env.NEXT_RUNTIME !== "nodejs") return;
  const { startPurchases } = await import("@/server/purchases/runtime");
  await startPurchases();
  const { watchSaleAllowance } = await import("@/server/saleAllowanceRuntime");
  watchSaleAllowance();
  const { startReferrals } = await import("@/server/referrals/runtime");
  startReferrals();
  const { startSplitRunner } = await import("@/server/packSplit/runtime");
  await startSplitRunner();
}
