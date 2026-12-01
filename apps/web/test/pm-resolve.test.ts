import { describe, expect, it } from "vitest";
import { PYTH_SOL_USD, type Template, TREASURY } from "../src/lib/pm/rules";
import { type Rpc, resolveTemplate } from "../src/lib/pm/sources";

const DAY0 = Date.UTC(2026, 11, 5) / 1000;
const USDC = "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v";
const A = TREASURY.mainnet;

type Entry = { signature: string; blockTime: number; memo: string | null; err: unknown; micro: number };
/** A fake chain: signatures newest first, each moving `micro` USDC into (or out of) the treasury. */
function chain(entries: Entry[]): Rpc {
  return async (method, params) => {
    if (method === "getSignaturesForAddress") {
      const [address, opts] = params as [string, { limit: number; before?: string }];
      expect(address).toBe(A);
      const from = opts.before ? entries.findIndex((e) => e.signature === opts.before) + 1 : 0;
      return entries.slice(from, from + Math.min(opts.limit, 2)).map(({ micro, ...e }) => e);
    }
    const e = entries.find((x) => x.signature === params[0]);
    if (!e) return null;
    return {
      blockTime: e.blockTime,
      meta: {
        err: e.err,
        preTokenBalances: [{ accountIndex: 1, mint: USDC, uiTokenAmount: { amount: "1000000000" } }],
        postTokenBalances: [
          { accountIndex: 1, mint: USDC, uiTokenAmount: { amount: String(1_000_000_000 + e.micro) } },
        ],
      },
      transaction: { message: { accountKeys: [{ pubkey: "payer" }, { pubkey: A }] } },
    };
  };
}
const open = (n: number, t: number, usd: number, over: Partial<Entry> = {}): Entry => ({
  signature: `s${n}`,
  blockTime: t,
  memo: `[44] cc-x${n}:open`,
  err: null,
  micro: usd * 1e6,
  ...over,
});
const deps = (rpc: Rpc) => ({ rpc, fetch: (async () => new Response("no")) as typeof fetch });

describe("resolving a pack market from the treasury account", () => {
  const entries = [
    open(1, DAY0 + 86400 + 5, 999), // next day: outside
    open(2, DAY0 + 86399, 100),
    { ...open(3, DAY0 + 5000, 50), memo: "[47] cc-x3:buyback", micro: -50e6 }, // payout out
    open(4, DAY0 + 4000, 25, { err: { InstructionError: 1 } }), // failed
    open(5, DAY0 + 3000, 250),
    { ...open(6, DAY0 + 2000, 10), memo: null }, // not a pack purchase
    open(7, DAY0, 25),
    open(8, DAY0 - 1, 999), // previous day: outside
  ];
  it("adds up what packs paid in across pages, and prints the query", async () => {
    const t: Template = { kind: "volume", day: "2026-12-05", threshold: 374 };
    const r = await resolveTemplate(t, "mainnet", deps(chain(entries)));
    expect(r.answer).toBe("yes"); // 100 + 250 + 25 = 375 > 374
    expect(r.lines.join("\n")).toContain("375");
    expect(r.lines.join("\n")).toContain(A);
  });
  it("answers No when the total only equals the threshold", async () => {
    const r = await resolveTemplate(
      { kind: "volume", day: "2026-12-05", threshold: 375 },
      "mainnet",
      deps(chain(entries)),
    );
    expect(r.answer).toBe("no");
  });
  it("counts purchases", async () => {
    const yes = await resolveTemplate(
      { kind: "count", day: "2026-12-05", threshold: 2 },
      "mainnet",
      deps(chain(entries)),
    );
    expect(yes.answer).toBe("yes");
    expect(yes.lines.join("\n")).toContain("3 pack purchases");
    const no = await resolveTemplate(
      { kind: "count", day: "2026-12-05", threshold: 3 },
      "mainnet",
      deps(chain(entries)),
    );
    expect(no.answer).toBe("no");
  });
  it("refuses when the history does not reach back to the start of the day", async () => {
    const short = entries.slice(0, 3);
    await expect(
      resolveTemplate({ kind: "count", day: "2026-12-05", threshold: 1 }, "mainnet", deps(chain(short))),
    ).rejects.toThrow(/history/);
  });
});

describe("resolving a price market from Pyth", () => {
  const t: Template = { kind: "sol", at: DAY0 + 16 * 3600, strike: 14235 };
  const reply = (price: string, expo: number, publish: number, status = 200) =>
    (async (url: string | URL | Request, init?: RequestInit) => {
      expect(String(url)).toContain(`/v2/updates/price/${t.at}`);
      expect(String(url)).toContain(PYTH_SOL_USD);
      expect((init?.headers as Record<string, string> | undefined)?.Authorization).toBe("Bearer key");
      return new Response(
        JSON.stringify({ parsed: [{ id: PYTH_SOL_USD, price: { price, expo, publish_time: publish } }] }),
        { status },
      );
    }) as typeof fetch;
  const run = (f: typeof fetch, key = "key") =>
    resolveTemplate(t, "mainnet", { rpc: async () => null, fetch: f, pythKey: key || undefined });
  it("compares the first price at or after the close with the strike", async () => {
    const yes = await run(reply("14236000000", -8, t.at + 1));
    expect(yes.answer).toBe("yes");
    expect(yes.lines.join("\n")).toContain("142.36");
    expect((await run(reply("14235000000", -8, t.at))).answer).toBe("no");
    expect((await run(reply("14234999999", -8, t.at))).answer).toBe("no");
  });
  it("refuses a price from before the close, a late one, a missing key and a failed request", async () => {
    await expect(run(reply("20000000000", -8, t.at - 1))).rejects.toThrow(/before/);
    await expect(run(reply("20000000000", -8, t.at + 600))).rejects.toThrow(/after/);
    await expect(run(reply("1", -8, t.at), "")).rejects.toThrow(/PYTH_API_KEY/);
    await expect(run(reply("1", -8, t.at, 401))).rejects.toThrow(/401/);
  });
});
