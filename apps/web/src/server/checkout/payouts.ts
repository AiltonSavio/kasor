import { getBase58Encoder } from "@solana/kit";
import { operatorKeyRefusal } from "./record";
import { readTransaction } from "./sale";
import type { CheckoutStore } from "./store";

/** The memo every payout transaction carries: a transfer without it is never read as a payout. */
export const PAYOUT_MEMO = "kasor:payout";
export const MEMO_PROGRAM = "MemoSq4gqABAXKb96qnH8TysNcWxMyWCqXgDLGmfcHr";

const SIGNATURE = /^[1-9A-HJ-NP-Za-km-z]{64,88}$/;
const json = (status: number, body: unknown) =>
  Response.json(body, { status, headers: { "cache-control": "no-store" } });

export type PayoutRead = {
  failed: boolean;
  /** The wallet whose USDC paid everyone else's. */
  payer: string;
  paid: { payee: string; amount: bigint }[];
  slot: bigint;
};

/**
 * Reads a finalized transaction as a payout: it carries the payout memo, one wallet's USDC fell and every other
 * change is a rise, together exactly what that wallet paid. Anything else is not a payout; an empty answer reads as
 * none (not finalized yet).
 */
export function payoutFromTransaction(result: unknown, usdcMint: string): PayoutRead | "invalid" | undefined {
  if (result == null) return undefined;
  const tx = readTransaction(result);
  if (!tx || tx.slot === null) return "invalid";
  const memos = (Array.isArray(tx.message.instructions) ? tx.message.instructions : []).flatMap((raw) => {
    const ix = raw as { programIdIndex?: unknown; data?: unknown };
    if (tx.keys[Number(ix?.programIdIndex)] !== MEMO_PROGRAM || typeof ix.data !== "string") return [];
    try {
      return [new TextDecoder().decode(getBase58Encoder().encode(ix.data))];
    } catch {
      return [];
    }
  });
  if (!memos.includes(PAYOUT_MEMO)) return "invalid";
  const usdc = tx.tokenChange(usdcMint);
  if (!usdc) return "invalid";
  const changes = Object.entries(usdc.change).filter(([, amount]) => amount !== 0n);
  const fell = changes.filter(([, amount]) => amount < 0n);
  const paid = changes.filter(([, amount]) => amount > 0n).map(([payee, amount]) => ({ payee, amount }));
  const total = paid.reduce((sum, p) => sum + p.amount, 0n);
  if (tx.failed) return { failed: true, payer: fell[0]?.[0] ?? "", paid: [], slot: tx.slot };
  if (fell.length !== 1 || paid.length === 0 || fell[0][1] !== -total || !tx.signers.includes(fell[0][0]))
    return "invalid";
  return { failed: false, payer: fell[0][0], paid, slot: tx.slot };
}

/**
 * Records a payout the operator has sent: `POST { signature }`. The server reads the transaction itself, finalized,
 * and records what each wallet received; it takes no amount from the request. Reporting one twice records it once.
 */
export async function payoutReply(
  request: Request,
  deps: {
    key: string | undefined;
    store: Pick<CheckoutStore, "recordPayout">;
    readPayout: (signature: string) => Promise<PayoutRead | "invalid" | undefined>;
    now: () => number;
  },
): Promise<Response> {
  const refused = operatorKeyRefusal(request, deps.key);
  if (refused) return refused;
  const body = (await request.json().catch(() => undefined)) as { signature?: unknown } | undefined;
  const signature = body?.signature;
  if (typeof signature !== "string" || !SIGNATURE.test(signature))
    return json(400, { error: "Send the payout transaction's signature." });
  const read = await deps.readPayout(signature);
  if (read === undefined)
    return json(409, { code: "NOT_FINAL", error: "This transaction is not finalized yet. Report it again." });
  if (read === "invalid" || read.failed)
    return json(422, { code: "NOT_A_PAYOUT", error: "This transaction is not a payout that went through." });
  deps.store.recordPayout(signature, read.paid, read.slot, deps.now());
  return json(200, {
    signature,
    payer: read.payer,
    paid: read.paid.map((p) => ({ payee: p.payee, amount: p.amount.toString() })),
  });
}
