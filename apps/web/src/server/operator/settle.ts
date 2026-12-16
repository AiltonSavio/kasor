export type ChainStatus = { confirmationStatus?: string | null; err: unknown } | null | undefined;
/** `paid`: finalized and it went through. `never`: it can no longer pay. `open`: not decided, so its money stays spoken for. */
export type PayoutFate = "paid" | "never" | "open";

const finalOf = (status: ChainStatus): PayoutFate | undefined =>
  status?.confirmationStatus === "finalized" ? (status.err ? "never" : "paid") : undefined;

/**
 * What became of a payout that was sent, judged for money: only finalized history decides. A confirmed success or
 * failure may sit on a fork that is dropped, so it stays open. A signature the chain does not show can never pay only
 * once the finalized height has passed its last valid block, one more read of the whole history still does not show
 * it, and the same RPC does show an older finalized transaction. Stricter than the rule for other sends, because calling a payout dead too early pays the debt twice.
 */
export async function payoutFate(
  sent: { signature: string; lastValidBlockHeight: bigint },
  chain: { status: (signature: string) => Promise<ChainStatus>; finalizedHeight: () => Promise<bigint> },
  /** A finalized transaction older than the payout: unless the RPC still shows it, its silence proves nothing. */
  witness?: string,
): Promise<PayoutFate> {
  const first = await chain.status(sent.signature);
  if (first) return finalOf(first) ?? "open";
  if ((await chain.finalizedHeight()) <= sent.lastValidBlockHeight) return "open";
  const again = await chain.status(sent.signature);
  if (again) return finalOf(again) ?? "open";
  return witness && finalOf(await chain.status(witness)) === "paid" ? "never" : "open";
}
