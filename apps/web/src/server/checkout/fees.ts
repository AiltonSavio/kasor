/**
 * Kasor's Pack Fee (2%, decided 2026-11-23) and an app's share of it (half, 2026-12-10): $0.25 to the app on a $25 pack
 * ripped through its checkout. The share is recorded for every paid rip from the fee record on, also on packs whose
 * machine carries no Pack Fee yet, and is paid by hand from the record.
 */
export const PACK_FEE_BPS = 200;

export function feeOf(price: bigint, packFeeBps: number): { packFee: bigint; share: bigint } {
  const packFee = (price * BigInt(packFeeBps)) / 10_000n;
  return { packFee, share: packFee / 2n };
}
