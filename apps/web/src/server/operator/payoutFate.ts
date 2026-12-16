export type ChainStatus = { confirmationStatus?: string | null; err: unknown } | null | undefined;
/** `paid`: finalized and it went through. `never`: it can no longer pay. `open`: not decided, so its money stays spoken for. */
export type PayoutFate = "paid" | "never" | "open";

const finalOf = (status: ChainStatus): PayoutFate | undefined =>
  status?.confirmationStatus === "finalized" ? (status.err ? "never" : "paid") : undefined;

/**
 * How many blocks past a payout's last valid block a status read without history still decides it. A validator's status
 * cache holds the signatures of its last 300 blocks, and a transaction can land only in the 151 blocks up to its last
 * valid one, so for 150 blocks after that the cache covers every block it could be in; 100 leaves room for a lagging node.
 */
export const STATUS_CACHE_REACH = 100n;

/**
 * What became of a payout that was sent, judged for money: only finalized history decides. A confirmed success or
 * failure may sit on a fork that is dropped, so it stays open. A signature the chain does not show can never pay only
 * once the finalized height has passed its last valid block and the status cache, which still covers every block it
 * could have landed in, does not show it either, read from a node that had reached that finalized slot: behind a load
 * balancer a lagging node has not seen the block a payout landed in. History alone cannot prove it absent: an RPC can
 * miss a transaction and still show older ones, and calling a landed payout dead pays the debt twice. Later, only the
 * operator can decide.
 */
export async function payoutFate(
  sent: { signature: string; lastValidBlockHeight: bigint },
  chain: {
    status: (signature: string) => Promise<ChainStatus>;
    /** The finalized block height and the slot of that block, from one response so they agree. */
    finalized: () => Promise<{ height: bigint; slot: bigint }>;
    /** The status from the answering node's status cache alone (`searchTransactionHistory: false`), and its slot. */
    recentStatus: (signature: string) => Promise<{ status: ChainStatus; slot: bigint }>;
  },
): Promise<PayoutFate> {
  const seen = await chain.status(sent.signature);
  if (seen) return finalOf(seen) ?? "open";
  const tip = await chain.finalized();
  if (tip.height <= sent.lastValidBlockHeight || tip.height - sent.lastValidBlockHeight > STATUS_CACHE_REACH)
    return "open";
  const recent = await chain.recentStatus(sent.signature);
  if (recent.status) return finalOf(recent.status) ?? "open";
  return recent.slot >= tip.slot ? "never" : "open";
}
