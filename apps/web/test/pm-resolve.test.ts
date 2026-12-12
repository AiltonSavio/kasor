import { describe, expect, it } from "vitest";
import { MIN_PACK_USDC, ruleFor, type Template, TREASURY } from "../src/lib/pm/rules";
import { packDays, type Rpc, resolveTemplate } from "../src/lib/pm/sources";
import { POUCH_PRICES } from "../src/lib/pouches";

const DAY0 = Date.UTC(2026, 11, 5) / 1000;
const USDC = "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v";
const A = TREASURY.mainnet;

type Entry = { signature: string; blockTime: number; memo: string | null; err: unknown; micro: number };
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
  micro: Math.round(usd * 1e6),
  ...over,
});
const deps = (rpc: Rpc) => ({ rpc });

describe("resolving a pack market from the treasury account", () => {
  const entries = [
    open(1, DAY0 + 86400 + 5, 999),
    open(2, DAY0 + 86399, 100),
    { ...open(3, DAY0 + 5000, 50), memo: "[47] cc-x3:buyback", micro: -50e6 },
    open(4, DAY0 + 4000, 25, { err: { InstructionError: 1 } }),
    open(5, DAY0 + 3000, 250),
    { ...open(6, DAY0 + 2000, 10), memo: null },
    open(7, DAY0, 25),
    open(8, DAY0 - 1, 999),
  ];
  const noisy = [
    open(20, DAY0 + 9000, 0),
    open(21, DAY0 + 8000, 0.01),
    open(22, DAY0 + 7000, -5),
    ...entries.slice(1, 7),
  ];
  it("adds up what packs paid in across pages, and prints the query", async () => {
    const t: Template = { kind: "volume", day: "2026-12-05", threshold: 374 };
    const r = await resolveTemplate(t, "mainnet", deps(chain(entries)));
    expect(r.answer).toBe("yes");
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
  it("counts a purchase whose memo carries Collector Crypt's version after :open, as devnet writes it", async () => {
    // Newest first, as the chain lists them: both fall inside the day.
    const versioned = [
      entries[0] as Entry,
      open(9, DAY0 + 6000, 25, {
        memo: "[117] cc-x9:open:v22142:cd6d5e9eabf49f6e52a251bab5e098ac5ae590591c46144ac41eee89b62eb510c",
      }),
      open(10, DAY0 + 6500, 25, { memo: "[60] cc-x10:open:refund" }),
      ...entries.slice(1),
    ];
    const r = await resolveTemplate(
      { kind: "count", day: "2026-12-05", threshold: 3 },
      "mainnet",
      deps(chain(versioned)),
    );
    expect(r.lines.join("\n")).toContain("4 pack purchases");
  });

  it("skips a transaction that only mentions the treasury, or adds less than the cheapest pack, in volume and in count", async () => {
    const volume = await resolveTemplate(
      { kind: "volume", day: "2026-12-05", threshold: 374 },
      "mainnet",
      deps(chain([entries[0], ...noisy, entries[7]])),
    );
    expect(volume.answer).toBe("yes");
    expect(volume.lines.join("\n")).toContain("375");
    const count = await resolveTemplate(
      { kind: "count", day: "2026-12-05", threshold: 3 },
      "mainnet",
      deps(chain([entries[0], ...noisy, entries[7]])),
    );
    expect(count.answer).toBe("no");
    expect(count.lines.join("\n")).toContain("3 pack purchases");
  });
  it("counts a purchase of exactly the cheapest pack, and states that minimum in the rule", async () => {
    const only = [open(1, DAY0 + 10, 25), open(2, DAY0, 24.99)];
    const r = await resolveTemplate(
      { kind: "count", day: "2026-12-05", threshold: 1 },
      "mainnet",
      deps(chain([...only, open(3, DAY0 - 1, 25)])),
    );
    expect(r.lines.join("\n")).toContain("1 pack purchases");
    expect(ruleFor("Packs bought on 2026-12-05 UTC: more than 3?", "mainnet")?.source).toContain(
      "$25 or more",
    );
  });
  it("the smallest pack the rule names is the smallest price the app has art for", () => {
    expect(MIN_PACK_USDC).toBe(BigInt(Math.min(...POUCH_PRICES)) * 1_000_000n);
  });
  it("refuses when the history does not reach back to the start of the day", async () => {
    const short = entries.slice(0, 3);
    await expect(
      resolveTemplate({ kind: "count", day: "2026-12-05", threshold: 1 }, "mainnet", deps(chain(short))),
    ).rejects.toThrow(/history/);
  });
});

describe("estimating each UTC day for a market's threshold", () => {
  it("counts each day's marked purchases and prices them at the sampled mean pack", async () => {
    const entries = [
      open(1, DAY0 + 86400 + 5, 40),
      open(2, DAY0 + 86399, 100),
      open(3, DAY0 + 5000, 250),
      open(4, DAY0 + 3000, 10, { memo: "[44] cc-x4:buyback" }),
      open(5, DAY0 - 86400 + 7, 30),
      open(6, DAY0 - 86400 - 1, 999),
    ];
    const days = await packDays({ rpc: chain(entries) }, "mainnet", "2026-12-05", 2);
    expect(days).toEqual([
      { day: "2026-12-04", count: 1, volumeUsd: 126 },
      { day: "2026-12-05", count: 2, volumeUsd: 252 },
    ]);
  });
  it("reads at most 25 purchases in full", async () => {
    const many = [
      ...Array.from({ length: 100 }, (_, i) => open(i, DAY0 + 200 - i, 50)),
      open(200, DAY0 - 1, 50),
    ];
    let reads = 0;
    const rpc = chain(many);
    const counting: Rpc = async (m, p) => {
      if (m === "getTransaction") reads++;
      return rpc(m, p);
    };
    const [day] = await packDays({ rpc: counting }, "mainnet", "2026-12-05", 1);
    expect(day).toEqual({ day: "2026-12-05", count: 100, volumeUsd: 5000 });
    expect(reads).toBeLessThanOrEqual(25);
  });
});
