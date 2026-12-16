import { feeOf } from "../checkout/fees";
import type { OperatorSale } from "../checkout/operator";

export type Tally = { packs: number; volume: bigint; sold: number; soldFor: bigint };
const none = (): Tally => ({ packs: 0, volume: 0n, sold: 0, soldFor: 0n });

export type Analytics = {
  total: Tally;
  /** The Pack Fee Collector Crypt owes Kasor by this record: half for each pack and half for each Card sold. */
  packFee: bigint;
  byDay: Record<string, Tally>;
  byPack: Record<string, Tally>;
  byChannel: Record<string, Tally>;
  byPage: Record<string, Tally>;
  byApp: Record<string, Tally>;
  buyers: number;
};

/**
 * Sales the operator reads at a glance: packs paid for and delivered (a refunded pack is no sale), by UTC day, pack,
 * door, page and app, and the Cards sold back through the checkout. `packFeeBps` is the whole Pack Fee: half of it is
 * owed for a pack and half for its Card's sale.
 */
export function analyse(sales: OperatorSale[], packFeeBps: number): Analytics {
  const out: Analytics = {
    total: none(),
    packFee: 0n,
    byDay: {},
    byPack: {},
    byChannel: {},
    byPage: {},
    byApp: {},
    buyers: 0,
  };
  const buyers = new Set<string>();
  for (const s of sales) {
    if (!s.delivered || s.resolved) continue;
    const price = BigInt(s.price);
    const fee = feeOf(price, packFeeBps, 10_000);
    out.packFee += fee.atRip + (s.sold ? fee.atSale : 0n);
    buyers.add(s.wallet);
    const groups: [Record<string, Tally>, string | undefined][] = [
      [out.byDay, new Date(s.reservedAt).toISOString().slice(0, 10)],
      [out.byPack, s.pack ?? "unknown"],
      [out.byChannel, s.channel],
      [out.byPage, s.page],
      [out.byApp, s.app],
    ];
    const tallies = [out.total];
    for (const [group, key] of groups) {
      if (!key) continue;
      group[key] ??= none();
      tallies.push(group[key]);
    }
    for (const tally of tallies) {
      tally.packs++;
      tally.volume += price;
      if (s.sold) {
        tally.sold++;
        tally.soldFor += BigInt(s.sold.amount);
      }
    }
  }
  out.buyers = buyers.size;
  return out;
}
