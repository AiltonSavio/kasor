import { type RpcTransaction, type Trade, tradesFrom } from "@/lib/pm/history";

/** A JSON-RPC call to a Solana node: the method and its params, answered with the response's `result`. */
export type RpcCall = (method: string, params: unknown[]) => Promise<unknown>;

/** How many transactions are read from the node at once. */
const AT_ONCE = 4;

/**
 * A market's trades read from its transactions on chain, kept in memory: the first read takes every transaction, each
 * later read asks only for the signatures newer than the newest it has and reads those.
 */
export function createTradeReader(call: RpcCall, program: string) {
  const known = new Map<string, { newest: string | undefined; transactions: RpcTransaction[] }>();
  return {
    async trades(market: string): Promise<Trade[]> {
      const held = known.get(market) ?? { newest: undefined, transactions: [] };
      const fresh = (await call("getSignaturesForAddress", [
        market,
        { limit: 1000, commitment: "confirmed", ...(held.newest ? { until: held.newest } : {}) },
      ])) as { signature: string; err: unknown }[];
      const added: RpcTransaction[] = [];
      const wanted = fresh.filter((s) => !s.err).map((s) => s.signature);
      for (let i = 0; i < wanted.length; i += AT_ONCE)
        added.push(
          ...((await Promise.all(
            wanted
              .slice(i, i + AT_ONCE)
              .map((signature) =>
                call("getTransaction", [
                  signature,
                  { encoding: "json", maxSupportedTransactionVersion: 0, commitment: "confirmed" },
                ]),
              ),
          )) as RpcTransaction[]),
        );
      const next = {
        newest: fresh[0]?.signature ?? held.newest,
        transactions: [...held.transactions, ...added],
      };
      known.set(market, next);
      return tradesFrom(next.transactions, market, program);
    },
  };
}

/** A JSON-RPC call over HTTP to `endpoint`. */
export function rpcOver(endpoint: string): RpcCall {
  return async (method, params) => {
    const res = await fetch(endpoint, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
    });
    const body = (await res.json()) as { result?: unknown; error?: { message: string } };
    if (body.error) throw new Error(body.error.message);
    return body.result;
  };
}
