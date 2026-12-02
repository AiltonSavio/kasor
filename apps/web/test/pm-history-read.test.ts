import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import type { RpcTransaction } from "../src/lib/pm/history";
import networks from "../src/lib/pm/networks.json";
import { createTradeReader } from "../src/server/marketHistory";

const recorded = JSON.parse(
  readFileSync(new URL("./fixtures/pm-history-EsFLs1f3.json", import.meta.url), "utf8"),
) as { market: string; signatures: { signature: string }[]; transactions: RpcTransaction[] };

/** An RPC serving the recorded market: newest signatures first, `until` stopping before a known one. */
function fakeRpc(signatures: { signature: string }[]) {
  const rpc = {
    signatures,
    calls: [] as string[],
    call: async (_method: string, _params: unknown[]): Promise<unknown> => null,
  };
  rpc.call = async (method: string, params: unknown[]) => {
    rpc.calls.push(method);
    if (method === "getSignaturesForAddress") {
      const until = (params[1] as { until?: string }).until;
      const stop = until ? rpc.signatures.findIndex((s) => s.signature === until) : -1;
      return stop < 0 ? rpc.signatures : rpc.signatures.slice(0, stop);
    }
    const signature = params[0] as string;
    return recorded.transactions.find((t) => t?.transaction.signatures[0] === signature) ?? null;
  };
  return rpc;
}

describe("reading a market's trades from the chain (ticket 100)", () => {
  it("reads every transaction once, then only the signatures, until a new one arrives", async () => {
    const rpc = fakeRpc(recorded.signatures.slice(1));
    const reader = createTradeReader((method, params) => rpc.call(method, params), networks.program);
    expect(await reader.trades(recorded.market)).toHaveLength(8);
    expect(rpc.calls.filter((m) => m === "getTransaction")).toHaveLength(9);
    rpc.calls.length = 0;
    expect(await reader.trades(recorded.market)).toHaveLength(8);
    expect(rpc.calls).toEqual(["getSignaturesForAddress"]);
    // the newest swap lands: only it is read
    rpc.signatures = recorded.signatures;
    rpc.calls.length = 0;
    expect(await reader.trades(recorded.market)).toHaveLength(9);
    expect(rpc.calls.filter((m) => m === "getTransaction")).toHaveLength(1);
  });
});
