/**
 * Kasor's Pack Fee (2%, decided 2026-11-23) reaches Kasor in two halves: one when a pack is bought, one only if its
 * Card is sold back. Each half is split down the middle with the partner the pack came through (2026-12-15): the app
 * whose checkout it was ripped in, or the owner of the published token page it was opened from. On a $25 pack the
 * partner is owed $0.125 for the rip and another $0.125 once the Card is sold, so neither side is ever owed a share
 * of a half Kasor was not paid. Shares are recorded also on packs whose machine carries no Pack Fee yet, and are paid
 * by hand from the record.
 */
export const PACK_FEE_BPS = 200;
/** An app's share of the Pack Fee, in basis points of the fee. */
export const APP_SHARE_BPS = 5_000;
/** A page owner's share of the Pack Fee, in basis points of the fee. */
export const PAGE_OWNER_SHARE_BPS = 5_000;

export type Fee = {
  packFee: bigint;
  /** The partner's whole share, owed in full once the Card is sold. */
  share: bigint;
  /** The part owed for the rip alone, and the part the sale adds: together exactly `share`. */
  atRip: bigint;
  atSale: bigint;
};

export function feeOf(price: bigint, packFeeBps: number, shareBps: number = APP_SHARE_BPS): Fee {
  const packFee = (price * BigInt(packFeeBps)) / 10_000n;
  const share = (packFee * BigInt(shareBps)) / 10_000n;
  const atRip = share / 2n;
  return { packFee, share, atRip, atSale: share - atRip };
}

/** What a partner is owed for one paid pack now: the rip's part, and the sale's once its Card is sold. */
export const owedOf = (fee: Fee, sold: boolean): bigint => fee.atRip + (sold ? fee.atSale : 0n);
