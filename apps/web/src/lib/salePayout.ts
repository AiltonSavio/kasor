import type { Address } from "@solana/kit";
import { readWalletPayout } from "./claimRead";
import { browserStore, recordSalePayout, type SoldRecord } from "./history";

/** What a sale paid the wallet: kept with the sale, or read from its transaction and kept. */
export async function readSalePayout(sale: SoldRecord, wallet: Address): Promise<bigint | undefined> {
  if (sale.refund !== undefined) return BigInt(sale.refund);
  if (!sale.signature) return undefined;
  const amount = await readWalletPayout(sale.signature, wallet);
  if (amount !== undefined) recordSalePayout(browserStore(), wallet, sale.card, sale.signature, amount);
  return amount;
}
