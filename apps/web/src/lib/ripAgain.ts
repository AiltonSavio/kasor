import { type DrawBinding, drawFee } from "@kasor/sdk";
import { drawLimit, type Limits, tooLittleToBorrow } from "./borrow";
import { formatCents, formatOwedCents } from "./money";
import type { Pack } from "./packs";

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

/** The limit that kept a Card from covering its whole pack, named under the figures; undefined when it covers it. */
export function limitWords(
  offer: RipAgainOffer | NoRipAgain,
  limits: Pick<Limits, "maxDrawBps">,
): string | undefined {
  if (!offer.ok || offer.limit === undefined) return undefined;
  const most =
    offer.limit === "card"
      ? `up to ${limits.maxDrawBps / 100}% of its Buyback Price`
      : offer.limit === "loan"
        ? "the most one Loan allows"
        : "what the Pool can lend right now";
  return `Your Card borrows ${most}. Your wallet adds the rest.`;
}

/**
 * What the sheet says above the packs when none can be ripped: the Card's own reason when it holds for every pack,
 * else what each pack's tile shows, never one pack's reason for all. Nothing while a pack can be ripped.
 */
export function noneWords(rows: readonly RipAgainRow[]): string | undefined {
  const reasons = rows.flatMap(({ offer }) => (offer.ok ? [] : [offer]));
  const [first] = reasons;
  if (!first || reasons.length < rows.length) return undefined;
  if (first.reason === "card-too-small" || first.reason === "pool-short") return noOfferWords(first);
  if (reasons.every((r) => r.reason === "wallet-short") && first.reason === "wallet-short")
    return `Your Card can borrow ${formatCents(first.borrow)} towards a pack. Add what a pack shows to your wallet to rip it.`;
  return "None of these packs can be ripped with this Card right now. Each one says why.";
}

const SHOWN = 3;

/** The packs Rip again shows a Card: the cheapest of the franchise it was pulled from, or of all packs when that is not known. */
export function ripAgainPacks(packs: readonly Pack[], from: Pack | undefined): Pack[] {
  const own = from ? packs.filter((p) => p.category.id === from.category.id) : [];
  return [...(own.length > 0 ? own : packs)].sort((a, b) => a.price - b.price).slice(0, SHOWN);
}

/** A listed pack's price in micro USDC and whether any of its tiers has stock: what Rip again borrows for. */
export function packTerms(pack: Pack): { price: bigint; inStock: boolean } {
  return {
    price: BigInt(Math.round(pack.price * 1_000_000)),
    inStock: pack.tiers.some((t) => (t.stock ?? 0) > 0),
  };
}

export type RipAgainRow = { pack: Pack; price: bigint; offer: RipAgainOffer | NoRipAgain };

/** Each pack with its price in USDC base units and what the Card offers towards it. */
export function ripAgainRows(input: {
  packs: readonly Pack[];
  buyback: bigint;
  limits: Limits;
  walletUsdc: bigint;
}): RipAgainRow[] {
  return input.packs.map((pack) => {
    const { price, inStock } = packTerms(pack);
    return { pack, price, offer: ripAgainOffer({ ...input, pack: { price, inStock } }) };
  });
}

/** The line under a pack's tile. */
export function tileLine(offer: RipAgainOffer | NoRipAgain): string {
  if (offer.ok) return offer.topUp === 0n ? "Fully covered" : `${formatCents(offer.topUp)} from your wallet`;
  if (offer.reason === "wallet-short") return `Add ${formatOwedCents(offer.short)} to your wallet`;
  if (offer.reason === "empty") return "Sold out";
  if (offer.reason === "pack-below-smallest") return "Below the smallest Loan";
  return "Not offered";
}

/** The pack Rip again starts on: the one asked for, else the pack the Card came from, else the first the Card can rip. */
export function startingPack(
  rows: readonly RipAgainRow[],
  asked?: string,
  from?: string,
): string | undefined {
  const offered = rows.filter((r) => r.offer.ok).map((r) => r.pack.code);
  return [asked, from, offered[0]].find((code) => code !== undefined && offered.includes(code));
}
