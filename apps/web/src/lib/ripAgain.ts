import { type DrawBinding, drawFee } from "@kasor/sdk";
import { drawLimit, type Limits, tooLittleToBorrow } from "./borrow";
import { formatCents, formatOwedCents } from "./money";

export type RipAgainOffer = {
  ok: true;
  /** What the Card borrows towards the pack. */
  borrow: bigint;
  /** What the wallet adds, when the Card cannot cover the whole pack. */
  topUp: bigint;
  fee: bigint;
  /** What the Loan asks back by its Deadline. */
  repay: bigint;
  /** The limit that kept the Card from covering the pack, when one did. */
  limit: DrawBinding | undefined;
};

export type NoRipAgain =
  | { ok: false; reason: "wallet-short"; borrow: bigint; short: bigint; limit: DrawBinding | undefined }
  | { ok: false; reason: "card-too-small" | "pool-short" | "pack-below-smallest"; smallest: bigint }
  | { ok: false; reason: "empty" };

/** What a Card borrows towards a pack and what the wallet adds, or why it offers no pack. */
export function ripAgainOffer(input: {
  buyback: bigint;
  limits: Limits;
  pack: { price: bigint; inStock: boolean };
  walletUsdc: bigint;
}): RipAgainOffer | NoRipAgain {
  if (!input.pack.inStock) return { ok: false, reason: "empty" };
  const { range, binding } = drawLimit(input.buyback, input.limits);
  if (!range) {
    const poolShort = binding === "pool" || binding === "total";
    return { ok: false, reason: poolShort ? "pool-short" : "card-too-small", smallest: input.limits.minDraw };
  }
  if (input.pack.price < range.min) return { ok: false, reason: "pack-below-smallest", smallest: range.min };
  const covers = input.pack.price <= range.max;
  const borrow = covers ? input.pack.price : range.max;
  const topUp = input.pack.price - borrow;
  const limit = covers ? undefined : binding;
  if (input.walletUsdc < topUp)
    return { ok: false, reason: "wallet-short", borrow, short: topUp - input.walletUsdc, limit };
  const fee = drawFee(borrow, input.limits.feeBps);
  return {
    ok: true,
    borrow,
    topUp,
    fee,
    repay: borrow + fee,
    limit,
  };
}

/** Why a Card offers no pack, in plain words. */
export function noOfferWords(no: NoRipAgain): string {
  if (no.reason === "empty") return "This pack is sold out right now.";
  if (no.reason === "pack-below-smallest")
    return `This pack costs less than the smallest amount to borrow, ${formatCents(no.smallest)}.`;
  if (no.reason === "wallet-short") {
    const why =
      no.limit === "loan"
        ? ", the most one Loan allows"
        : no.limit === "pool" || no.limit === "total"
          ? ", what the Pool can lend right now"
          : "";
    return `Your Card can borrow ${formatCents(no.borrow)} towards this pack${why}. Add ${formatOwedCents(no.short)} to your wallet to rip it.`;
  }
  return tooLittleToBorrow(no.reason === "pool-short" ? "pool" : "card", formatCents(no.smallest));
}
