export type ChainStatus = { confirmationStatus?: string | null; err: unknown } | null | undefined;
/** `paid`: finalized and it went through. `never`: it can no longer pay. `open`: not decided, so its money stays spoken for. */
export type PayoutFate = "paid" | "never" | "open";

const finalOf = (status: ChainStatus): PayoutFate | undefined =>
  status?.confirmationStatus === "finalized" ? (status.err ? "never" : "paid") : undefined;

/**
 * What became of a payout that was sent, judged for money: only finalized history decides. A confirmed success or
 * failure may sit on a fork that is dropped, so it stays open, and so does a payout the chain does not show: no read
 * from an RPC behind a load balancer proves it absent, and calling a landed payout dead pays the debt twice. Only the
 * operator, having found no such transaction in an explorer after it expired, calls it dead (`--not-landed`).
 */
export async function payoutFate(
  signature: string,
  chain: { status: (signature: string) => Promise<ChainStatus> },
): Promise<PayoutFate> {
  return finalOf(await chain.status(signature)) ?? "open";
}
