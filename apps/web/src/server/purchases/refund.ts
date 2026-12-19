/**
 * What the refund lane may do (`PURCHASE_REFUNDS`). `report`, the default until a real refund has been seen on mainnet:
 * a proven refund is named to the operator and the purchase is left as it is. `record`: a proven refund is recorded.
 * `off`: nothing is asked.
 */
export type RefundMode = "off" | "report" | "record";
export const refundMode = (setting: string | undefined): RefundMode =>
  setting === "record" ? "record" : setting === "off" ? "off" : "report";

/** What a refund is checked against: the purchase's own payment. */
export type RefundedPurchase = {
  wallet: string;
  mint: string;
  amount: number;
  paidSlot: number;
  signature: string;
};

const obj = (v: unknown): Record<string, unknown> | undefined =>
  typeof v === "object" && v !== null && !Array.isArray(v) ? (v as Record<string, unknown>) : undefined;
const list = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);

/**
 * The refund Collector Crypt's pack status names for this purchase, or nothing. The answer counts only when it is about
 * this purchase's own payment and wallet, so a wrong memo, another network's answer or a stale one names no refund.
 */
export function refundNamed(
  body: unknown,
  p: Pick<RefundedPurchase, "wallet" | "signature">,
): string | undefined {
  const pack = obj(obj(body)?.pack);
  if (!pack || pack.transaction_signature !== p.signature || pack.wallet !== p.wallet) return undefined;
  const refund = pack.refund_transaction_signature;
  if (pack.refunded !== true || typeof refund !== "string" || !refund || refund === p.signature)
    return undefined;
  return refund;
}

/**
 * Whether a finalized transaction really paid the buyer back: it succeeded after the payment, the buyer did not sign
 * it, it is not a buyback, token accounts the buyer owned before and after gained at least the Pack's amount, and at
 * least that much left one of Collector Crypt's own accounts (`sources`).
 */
export function refundProof(
  tx: unknown,
  p: RefundedPurchase,
  sources: readonly string[],
): { ok: true } | { ok: false; why: string } {
  const no = (why: string) => ({ ok: false as const, why });
  const found = obj(tx);
  const meta = obj(found?.meta);
  if (!found || !meta) return no("the chain has no finalized transaction with that signature");
  if (!("err" in meta) || meta.err !== null)
    return no("the transaction failed or does not state its outcome");
  if (typeof p.paidSlot !== "number") return no("the payment's slot is not known");
  if (typeof found.slot !== "number" || found.slot <= p.paidSlot) return no("it is not after the payment");
  const keys = list(obj(obj(found.transaction)?.message)?.accountKeys).map(obj);
  if (keys.length === 0) return no("the transaction lists no accounts");
  if (keys.some((key) => key?.pubkey === p.wallet && key.signer === true)) return no("the buyer signed it");
  if (list(meta.logMessages).some((line) => typeof line === "string" && line.includes(":buyback")))
    return no("it is a buyback's payout");
  if (!Array.isArray(meta.preTokenBalances) || !Array.isArray(meta.postTokenBalances))
    return no("it states no token balances");
  const at = (balances: unknown) =>
    new Map(
      list(balances)
        .map(obj)
        .filter((b) => b?.mint === p.mint && typeof b.accountIndex === "number")
        .map((b) => [b?.accountIndex as number, b] as const),
    );
  const before = at(meta.preTokenBalances);
  const after = at(meta.postTokenBalances);
  const amountOf = (b: Record<string, unknown> | undefined) =>
    BigInt(String(obj(b?.uiTokenAmount)?.amount ?? "0"));
  let gained = 0n;
  let left = 0n;
  for (const [index, post] of after) {
    const pre = before.get(index);
    const change = amountOf(post) - amountOf(pre);
    if (pre?.owner === p.wallet && post?.owner === p.wallet) gained += change;
    if (sources.includes(String(keys[index]?.pubkey))) left -= change;
  }
  const amount = BigInt(p.amount);
  if (gained < amount) return no("the buyer's own token accounts did not gain the Pack's price");
  if (left < amount) return no("the Pack's price did not leave the vault's account");
  return { ok: true };
}
