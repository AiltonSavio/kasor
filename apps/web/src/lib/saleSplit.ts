import { formatUsdc } from "./money";

const CENT = 10_000n;

export type SaleSplit = { price: bigint; repaid: bigint; received: bigint };

export function saleSplit({ price, received }: { price?: bigint; received: bigint }): SaleSplit {
  if (price === undefined || price <= received) return { price: received, repaid: 0n, received };
  return { price, repaid: price - received, received };
}

export function saleSplitText(split: SaleSplit): { price: string; repaid: string; received: string } {
  const price = (split.price / CENT) * CENT;
  const received = (split.received / CENT) * CENT;
  return { price: formatUsdc(price), repaid: formatUsdc(price - received), received: formatUsdc(received) };
}

export function saleProceeds(price: bigint, owed: bigint): SaleSplit {
  const received = price > owed ? price - owed : 0n;
  return { price, repaid: price - received, received };
}
