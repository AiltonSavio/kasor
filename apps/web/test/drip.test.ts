import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import {
  createDrip,
  createFileStore,
  createMemoryStore,
  DEFAULT_DRIP,
  type DripChain,
  type DripConfig,
} from "../src/server/drip";

const W = (n: number) => `${"1".repeat(31)}${"23456789ABCDEFGH"[n % 16]}`.padEnd(32, "1");

function fixture(overrides: Partial<DripConfig> = {}, funder = 3_000_000_000n) {
  const sent: string[] = [];
  let fail = false;
  let balance = funder;
  const chain: DripChain = {
    funderLamports: async () => balance,
    send: async (wallet) => {
      if (fail) throw new Error("rpc down");
      sent.push(wallet);
      balance -= 20_000_000n;
      return `sig-${sent.length}`;
    },
  };
  let t = Date.UTC(2026, 10, 22, 12, 0, 0);
  const store = createMemoryStore();
  const drip = createDrip({ config: { ...DEFAULT_DRIP, ...overrides }, store, chain, now: () => t });
  return { drip, sent, store, advance: (ms: number) => (t += ms), setFail: (v: boolean) => (fail = v) };
}

describe("the starter drip", () => {
  it("sends 0.02 SOL and 100 USDC to a new wallet", async () => {
    const f = fixture();
    const r = await f.drip(W(1), "1.1.1.1");
    expect(r).toMatchObject({ status: "dripped", lamports: "20000000", usdc: "100", signature: "sig-1" });
    expect(f.sent).toEqual([W(1)]);
  });

  it("once per wallet", async () => {
    const f = fixture();
    await f.drip(W(1), "1.1.1.1");
    expect((await f.drip(W(1), "2.2.2.2")).status).toBe("already-dripped");
    expect(f.sent).toHaveLength(1);
  });

  it("caps each IP address per hour, and lets it back in after the hour", async () => {
    const f = fixture({ perIpPerHour: 2 });
    expect((await f.drip(W(1), "9.9.9.9")).status).toBe("dripped");
    expect((await f.drip(W(2), "9.9.9.9")).status).toBe("dripped");
    expect((await f.drip(W(3), "9.9.9.9")).status).toBe("ip-limit");
    expect((await f.drip(W(4), "8.8.8.8")).status).toBe("dripped");
    f.advance(61 * 60_000);
    expect((await f.drip(W(3), "9.9.9.9")).status).toBe("dripped");
  });

  it("caps the total per day, and starts again the next day", async () => {
    const f = fixture({ perDay: 2, perIpPerHour: 100 });
    await f.drip(W(1), "a");
    await f.drip(W(2), "b");
    expect((await f.drip(W(3), "c")).status).toBe("daily-limit");
    f.advance(24 * 3_600_000);
    expect((await f.drip(W(3), "c")).status).toBe("dripped");
  });

  it("refuses when the funding wallet runs low, keeping its reserve", async () => {
    const f = fixture({}, 519_999_999n);
    expect((await f.drip(W(1), "a")).status).toBe("funder-low");
    expect(f.sent).toHaveLength(0);
    const ok = fixture({}, 520_000_000n);
    expect((await ok.drip(W(1), "a")).status).toBe("dripped");
  });

  it("refuses something that is not an address", async () => {
    const f = fixture();
    expect((await f.drip("hello", "a")).status).toBe("invalid-address");
    expect((await f.drip("", "a")).status).toBe("invalid-address");
  });

  it("a failed send uses up nothing: the wallet, IP and day are released", async () => {
    const f = fixture({ perIpPerHour: 1, perDay: 1 });
    f.setFail(true);
    expect((await f.drip(W(1), "a")).status).toBe("failed");
    f.setFail(false);
    expect((await f.drip(W(1), "a")).status).toBe("dripped");
  });

  it("two requests at once for the same wallet send once", async () => {
    const f = fixture();
    const [a, b] = await Promise.all([f.drip(W(1), "a"), f.drip(W(1), "a")]);
    expect([a.status, b.status].sort()).toEqual(["already-dripped", "dripped"]);
    expect(f.sent).toHaveLength(1);
  });
});

describe("the file store", () => {
  it("remembers wallets and counts across a restart", () => {
    const path = join(mkdtempSync(join(tmpdir(), "drip-")), "state.json");
    const a = createFileStore(path);
    a.addWallet(W(1));
    a.addIpHit("1.1.1.1", 5);
    a.addDay("2026-11-22");
    const b = createFileStore(path);
    expect(b.hasWallet(W(1))).toBe(true);
    expect(b.ipHits("1.1.1.1", 0)).toBe(1);
    expect(b.dayCount("2026-11-22")).toBe(1);
    expect(readFileSync(path, "utf8")).not.toMatch(/secret|private/i);
  });
});
