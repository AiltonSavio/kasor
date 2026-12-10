import { describeError } from "@/lib/errorWords";
import type { Pack } from "@/lib/packs";

/** A pack as the window offers it: its picture and price, and the price its payment is made for, in USDC base units. */
export type OfferedPack = { pack: Pack; cost: bigint };

/** The packs an app chose, in its order, as the window shows them; one not on sale now is left out. */
export function offeredPacks(codes: readonly string[], onSale: readonly Pack[]): OfferedPack[] {
  return codes.flatMap((code) => {
    const pack = onSale.find((p) => p.code === code);
    return pack ? [{ pack, cost: BigInt(Math.round(pack.price * 100)) * 10_000n }] : [];
  });
}

export const PACKS_UNREAD = "The packs could not be read. Trying again…";

/** The pack list as the window may show it: until it is read, no pack is said to be off sale. */
export function packListShown(
  onSale: readonly Pack[] | undefined,
  failed: boolean,
): { kind: "reading" } | { kind: "failed"; error: string } | { kind: "read"; packs: readonly Pack[] } {
  if (onSale) return { kind: "read", packs: onSale };
  return failed ? { kind: "failed", error: PACKS_UNREAD } : { kind: "reading" };
}

/** Kasor's words for a failure, without the partner's name: the window says the packs are sold by Kasor. */
export function checkoutError(error: unknown): string {
  return describeError(error)
    .replace(/Collector Crypt's/g, "The pack seller's")
    .replace(/Collector Crypt/g, "The pack seller");
}
