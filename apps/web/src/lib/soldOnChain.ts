import { findClaimTokenAddress } from "@kasor/sdk";
import type { Address, Signature } from "@solana/kit";
import { rpc } from "./chain";
import { readWalletPayout } from "./claimRead";
import { USDC_MINT } from "./config";
import { exitFromLogs } from "./exit";
import { browserStore, recordSalePayout, type SoldRecord } from "./history";

export async function readSalePayout(sale: SoldRecord, wallet: Address): Promise<bigint | undefined> {
  if (sale.refund !== undefined) return BigInt(sale.refund);
  if (!sale.signature) return undefined;
  const amount = await readWalletPayout(sale.signature, wallet);
  if (amount !== undefined) recordSalePayout(browserStore(), wallet, sale.card, sale.signature, amount);
  return amount;
}

export type SettledSale = { card: string; price: bigint; received: bigint; at: number; signature?: string };

export function salesFromLogs(
  transactions: readonly { logs: readonly string[]; blockTime: number | null; signature?: string }[],
  player: string,
): SettledSale[] {
  const out: SettledSale[] = [];
  for (const tx of transactions) {
    const exit = exitFromLogs(tx.logs);
    if (exit?.kind !== "settled" || exit.player !== player) continue;
    if (out.some((s) => s.card === exit.card)) continue;
    out.push({
      card: exit.card,
      price: exit.price,
      received: exit.toPlayer,
      at: (tx.blockTime ?? 0) * 1000,
      signature: tx.signature,
    });
  }
  return out;
}

export type SalesDeps = {
  listSignatures: (
    player: Address,
  ) => Promise<{ signature: string; err: unknown; blockTime: number | null }[]>;
  readLogs: (signature: string) => Promise<string[]>;
};

const liveDeps: SalesDeps = {
  listSignatures: async (player) => {
    const claim = await findClaimTokenAddress(player, USDC_MINT);
    const history = await rpc.getSignaturesForAddress(claim, { limit: 20, commitment: "confirmed" }).send();
    return history.map((e) => ({
      signature: e.signature,
      err: e.err,
      blockTime: e.blockTime === null ? null : Number(e.blockTime),
    }));
  },
  readLogs: async (signature) => {
    const tx = await rpc
      .getTransaction(signature as Signature, {
        maxSupportedTransactionVersion: 0,
        encoding: "json",
        commitment: "confirmed",
      })
      .send();
    return [...(tx?.meta?.logMessages ?? [])];
  },
};

export async function fetchSalesOnChain(player: Address, deps: SalesDeps = liveDeps): Promise<SettledSale[]> {
  const transactions: { logs: string[]; blockTime: number | null; signature: string }[] = [];
  try {
    for (const entry of await deps.listSignatures(player)) {
      if (entry.err) continue;
      try {
        transactions.push({
          logs: await deps.readLogs(entry.signature),
          blockTime: entry.blockTime,
          signature: entry.signature,
        });
      } catch {
        break;
      }
    }
  } catch {}
  return salesFromLogs(transactions, player);
}
