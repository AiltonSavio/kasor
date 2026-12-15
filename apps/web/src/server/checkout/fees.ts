/**
 * Kasor's Pack Fee (2%, decided 2026-11-23: half paid to Kasor when a pack is bought, half when its Card is sold
 * back) and the share of it owed to others, $0.25 on a $25 pack either way. An app is owed half for every paid rip
 * through its checkout (2026-12-10). The owner of a published token page is owed half for a pack opened from it
 * whose Card is sold through the checkout: the half Kasor is paid on the sale (2026-12-15). Shares are recorded also
 * on packs whose machine carries no Pack Fee yet, and are paid by hand from the record.
 */
export const PACK_FEE_BPS = 200;
/** An app's share of the Pack Fee, in basis points of the fee. */
export const APP_SHARE_BPS = 5_000;
/** A page owner's share of the Pack Fee, in basis points of the fee. */
export const PAGE_OWNER_SHARE_BPS = 5_000;

export function feeOf(
  price: bigint,
  packFeeBps: number,
  shareBps: number = APP_SHARE_BPS,
): { packFee: bigint; share: bigint } {
  const packFee = (price * BigInt(packFeeBps)) / 10_000n;
  return { packFee, share: (packFee * BigInt(shareBps)) / 10_000n };
}
