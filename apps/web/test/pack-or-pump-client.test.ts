import { describe, expect, it } from "vitest";
import { coinGeckoLine } from "@/server/packOrPump/client";

/** CoinGecko after the Analyst access ends: the Analyst key is refused everything, the Demo key all but the megafilter. */
function afterAnalyst() {
  const sent: string[] = [];
  const fetchFn = (async (url: string, init: RequestInit) => {
    const headers = init.headers as Record<string, string>;
    const analyst = "x-cg-pro-api-key" in headers;
    sent.push(`${analyst ? "analyst" : "demo"} ${new URL(url).pathname}`);
    const refused = analyst || url.includes("/megafilter");
    return new Response(refused ? "{}" : JSON.stringify({ data: [] }), { status: refused ? 401 : 200 });
  }) as typeof fetch;
  return { sent, fetchFn };
}

describe("the job's line to CoinGecko", () => {
  it("once the Analyst key is refused, asks the same read with the Demo key and stays on the Demo plan", async () => {
    const { sent, fetchFn } = afterAnalyst();
    const cg = coinGeckoLine({ pro: "analyst-key", demo: "demo-key" }, fetchFn);
    expect(cg.plan).toBe("pro");
    expect((await cg.ask("/onchain/networks/solana/new_pools?page=1")).status).toBe(200);
    expect(cg.plan).toBe("demo");
    expect((await cg.ask("/onchain/pools/megafilter?networks=solana")).status).toBe(401);
    expect(sent).toEqual([
      "analyst /api/v3/onchain/networks/solana/new_pools",
      "demo /api/v3/onchain/networks/solana/new_pools",
      "demo /api/v3/onchain/pools/megafilter",
    ]);
  });

  it("starts on the Demo key when told the Analyst key was refused lately", async () => {
    const { sent, fetchFn } = afterAnalyst();
    const cg = coinGeckoLine({ pro: "analyst-key", demo: "demo-key" }, fetchFn, { startOn: "demo" });
    expect(cg.plan).toBe("demo");
    await cg.ask("/onchain/networks/solana/new_pools?page=1");
    expect(sent).toEqual(["demo /api/v3/onchain/networks/solana/new_pools"]);
  });

  it("runs on the Demo plan when it has only the Demo key", () => {
    expect(coinGeckoLine({ demo: "demo-key" }, afterAnalyst().fetchFn).plan).toBe("demo");
    expect(() => coinGeckoLine({}, afterAnalyst().fetchFn)).toThrow(/COINGECKO/);
  });
});
