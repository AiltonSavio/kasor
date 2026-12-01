// Runs once when the Next server starts. The purchase service needs no request to work: it resumes every paid pack that
// is not opened yet (ticket 61), and the referral lane credits what completed (ticket 43). Node only: the Edge runtime has
// no file to own.
export async function register() {
  if (process.env.NEXT_RUNTIME !== "nodejs") return;
  const { startPurchases } = await import("@/server/purchases/runtime");
  await startPurchases();
  const { startReferrals } = await import("@/server/referrals/runtime");
  startReferrals();
  // ticket 77: buys, confirms, refunds and closes Pack Splits; off unless its three settings are set, and devnet only
  const { startSplitRunner } = await import("@/server/packSplit/runtime");
  await startSplitRunner();
}
