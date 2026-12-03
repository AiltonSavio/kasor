import { type RpcTransaction, type Trade, tradesFrom } from "@/lib/pm/history";

export type RpcCall = (method: string, params: unknown[]) => Promise<unknown>;

const AT_ONCE = 4;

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
