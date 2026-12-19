import { findClaimTokenAddress } from "@kasor/sdk";
import type { Address } from "@solana/kit";
import { rpc } from "./chain";
import { RPC_URL, USDC_MINT } from "./config";
import { exitFromLogs } from "./exit";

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
  /** One request for these transactions' logs; a call the RPC refused answers undefined. */
  readLogs: (signatures: string[]) => Promise<(string[] | undefined)[]>;
};

/** The RPC proxy's most calls in one JSON-RPC request (`MAX_BATCH` in server/rpcProxy.ts). */
const BATCH = 8;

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
  readLogs: async (signatures) => {
    const res = await fetch(RPC_URL, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(
        signatures.map((signature, id) => ({
          jsonrpc: "2.0",
          id,
          method: "getTransaction",
          params: [
            signature,
            { maxSupportedTransactionVersion: 0, encoding: "json", commitment: "confirmed" },
          ],
        })),
      ),
    });
    if (!res.ok) return signatures.map(() => undefined);
    const answers = (await res.json()) as { id: number; result?: { meta?: { logMessages?: string[] } } }[];
    const byId = new Map(answers.map((a) => [a.id, a]));
    return signatures.map((_, id) => {
      const answer = byId.get(id);
      return answer && "result" in answer ? [...(answer.result?.meta?.logMessages ?? [])] : undefined;
    });
  },
};

export async function fetchSalesOnChain(player: Address, deps: SalesDeps = liveDeps): Promise<SettledSale[]> {
  const transactions: { logs: string[]; blockTime: number | null; signature: string }[] = [];
  try {
    const entries = (await deps.listSignatures(player)).filter((entry) => !entry.err);
    for (let start = 0; start < entries.length; start += BATCH) {
      const batch = entries.slice(start, start + BATCH);
      const logs = await deps.readLogs(batch.map((entry) => entry.signature));
      // A refused call (a rate limit) ends the list there: the sales read before it are kept.
      const refused = logs.indexOf(undefined);
      for (const [i, entry] of batch.entries()) {
        const read = logs[i];
        if (refused !== -1 && i >= refused) break;
        if (read) transactions.push({ logs: read, blockTime: entry.blockTime, signature: entry.signature });
      }
      if (refused !== -1) break;
    }
  } catch {}
  return salesFromLogs(transactions, player);
}
