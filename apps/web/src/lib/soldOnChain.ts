import { findClaimTokenAddress } from "@card-margin/sdk";
import type { Address, Signature } from "@solana/kit";
import { rpc } from "./chain";
import { readWalletPayout } from "./claim";
import { USDC_MINT } from "./config";
import { exitFromLogs } from "./exit";
import { browserStore, recordSalePayout, type SoldRecord } from "./history";

/** Use the amount already recorded, or recover the Player's own sale from its confirmed signature. */
export async function readSalePayout(sale: SoldRecord, wallet: Address): Promise<bigint | undefined> {
  if (sale.refund !== undefined) return BigInt(sale.refund);
  if (!sale.signature) return undefined;
  const amount = await readWalletPayout(sale.signature, wallet);
  if (amount !== undefined) recordSalePayout(browserStore(), wallet, sale.card, sale.signature, amount);
  return amount;
}

/** A Card sold for this Player, read from the chain's own Settled event: the Bot's sale after a Deadline, or their give-up. */
export type SettledSale = { card: string; price: bigint; received: bigint; at: number; signature?: string };

/** The sales in a list of transactions' logs that belong to `player`, newest first as given; a repeated Card is listed once. */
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

/**
 * The Cards sold for this Player that left a trace on the chain: a Settle that credited the Player's Claim account (the
 * Bot's sale after a Deadline). The Player's own give-up is recorded where it happens; the chain keeps no list of them.
 */
export type SalesDeps = {
  /** The newest signatures that touched the Player's Claim account, with their block times. */
  listSignatures: (
    player: Address,
  ) => Promise<{ signature: string; err: unknown; blockTime: number | null }[]>;
  /** One transaction's logs; throws when the RPC refuses. */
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
        // The RPC refused one read (a rate limit, say): keep what was read so far and stop, rather than list nothing.
        break;
      }
    }
  } catch {
    // the history could not be listed: the sales this browser made itself are still shown
  }
  return salesFromLogs(transactions, player);
}
