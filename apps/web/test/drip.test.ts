import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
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
  type DripRecords,
  releaseDrip,
  reserveDrip,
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
  it("sends 0.02 SOL and 300 USDC to a new wallet", async () => {
    const f = fixture();
    const r = await f.drip(W(1), "1.1.1.1");
    expect(r).toMatchObject({ status: "dripped", lamports: "20000000", usdc: "300", signature: "sig-1" });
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

const ASK = { ip: "1.1.1.1", at: Date.UTC(2026, 10, 22, 12), perIpPerHour: 5, perDay: 100 };

describe("the file store", () => {
  it("remembers wallets and counts across a restart", async () => {
    const path = join(mkdtempSync(join(tmpdir(), "drip-")), "state.json");
    const a = createFileStore(path);
    expect(await a.reserve({ ...ASK, wallet: W(1) })).toBe("reserved");
    const b = createFileStore(path);
    expect(await b.reserve({ ...ASK, wallet: W(1) })).toBe("already-dripped");
    expect(await b.reserve({ ...ASK, wallet: W(2), perIpPerHour: 1 })).toBe("ip-limit");
    expect(await b.reserve({ ...ASK, wallet: W(2), ip: "2.2.2.2", perDay: 1 })).toBe("daily-limit");
    expect(readFileSync(path, "utf8")).not.toMatch(/secret|private/i);
  });

  it("still reads the record a server wrote before the stores changed", async () => {
    const path = join(mkdtempSync(join(tmpdir(), "drip-")), "state.json");
    writeFileSync(
      path,
      JSON.stringify({
        wallets: [W(1)],
        ips: [{ ip: "1.1.1.1", at: ASK.at - 1000 }],
        days: { "2026-11-22": 1 },
      }),
    );
    const store = createFileStore(path);
    expect(await store.reserve({ ...ASK, wallet: W(1) })).toBe("already-dripped");
    expect(await store.reserve({ ...ASK, wallet: W(2), perIpPerHour: 1 })).toBe("ip-limit");
    expect(await store.reserve({ ...ASK, wallet: W(2), perDay: 1, ip: "3.3.3.3" })).toBe("daily-limit");
    await store.reserve({ ...ASK, wallet: W(3) });
    expect(JSON.parse(readFileSync(path, "utf8"))).toEqual({
      wallets: [W(1), W(3)],
      ips: [
        { ip: "1.1.1.1", at: ASK.at - 1000 },
        { ip: "1.1.1.1", at: ASK.at },
      ],
      days: { "2026-11-22": 2 },
    });
  });
});

describe("the drip's record in a Durable Object's storage", () => {
  function storage() {
    const kept = new Map<string, unknown>();
    const records: DripRecords = {
      get: async <T>(key: string) => kept.get(key) as T | undefined,
      put: async (key, value) => void kept.set(key, structuredClone(value)),
      delete: async (key) => void kept.delete(key),
    };
    return { records, kept };
  }

  it("remembers a funded wallet for every instance that asks after", async () => {
    const { records } = storage();
    expect(await reserveDrip(records, { ...ASK, wallet: W(1) })).toBe("reserved");
    expect(await reserveDrip(records, { ...ASK, wallet: W(1), ip: "2.2.2.2" })).toBe("already-dripped");
  });

  it("a release gives back exactly what the reservation took", async () => {
    const { records, kept } = storage();
    await reserveDrip(records, { ...ASK, wallet: W(1) });
    const before = structuredClone([...kept]);
    const ask = { ...ASK, wallet: W(2), at: ASK.at + 5 };
    await reserveDrip(records, ask);
    await releaseDrip(records, ask);
    expect([...kept]).toEqual(before);
  });

  it("forgets an address's requests once they are an hour old", async () => {
    const { records, kept } = storage();
    await reserveDrip(records, { ...ASK, wallet: W(1) });
    await reserveDrip(records, { ...ASK, wallet: W(2), at: ASK.at + 3_600_001 });
    expect(kept.get("ip:1.1.1.1")).toEqual([ASK.at + 3_600_001]);
  });
});
