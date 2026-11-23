import { describe, expect, it } from "vitest";
import { listPacks as listPacksFor, markEmpty, probeMachine } from "../src/server/packs";
import machines from "./fixtures/machines-devnet-2026-11-22.json";

type Options = Parameters<typeof listPacksFor>[0];
/** Every machine counts as Core unless a test says otherwise. */
const listPacks = (options: Options = {}) => listPacksFor({ isCoreMachine: async () => true, ...options });

/** A fake Collector Crypt: the machine list, and generatePack answering by code. */
function fakeCc(emptyCodes: Set<string>) {
  const probed: string[] = [];
  const fetchFn = (async (url: string, init?: RequestInit) => {
    if (String(url).endsWith("/api/machines")) return new Response(JSON.stringify(machines), { status: 200 });
    const { packType } = JSON.parse(String(init?.body)) as { packType: string };
    probed.push(packType);
    return emptyCodes.has(packType)
      ? new Response(JSON.stringify({ error: "Internal server error", details: "Machine is empty" }), {
          status: 500,
        })
      : new Response(JSON.stringify({ memo: `cc-${packType}`, transaction: "AAAA" }), { status: 200 });
  }) as unknown as typeof fetch;
  return { fetchFn, probed };
}

describe("listPacks", () => {
  it("offers one confirmed pack per price, cheapest first, never above the ceiling", async () => {
    const cc = fakeCc(new Set(["pokemon_250", "onepiece_250"]));
    const packs = await listPacks({ fetchFn: cc.fetchFn, now: () => 1_000_000_000 });
    expect(packs.map((p) => p.price)).toEqual([...packs.map((p) => p.price)].sort((a, b) => a - b));
    expect(new Set(packs.map((p) => p.price)).size).toBe(packs.length);
    expect(packs.every((p) => p.price <= 250)).toBe(true);
    expect(packs.map((p) => p.code)).not.toContain("pokemon_250");
    expect(packs.find((p) => p.price === 50)?.code).toBe("onepiece_50");
    expect(packs.find((p) => p.price === 250)?.code).not.toBe("onepiece_250");
  });

  it("does not ask again within the cache time, and asks again after it", async () => {
    const cc = fakeCc(new Set());
    await listPacks({ fetchFn: cc.fetchFn, now: () => 2_000_000_000 });
    const first = cc.probed.length;
    await listPacks({ fetchFn: cc.fetchFn, now: () => 2_000_000_000 + 60_000 });
    expect(cc.probed.length).toBe(first);
    await listPacks({ fetchFn: cc.fetchFn, now: () => 2_000_000_000 + 6 * 60_000 });
    expect(cc.probed.length).toBeGreaterThan(first);
  });

  it("leaves out a machine reported empty at rip time, until the short cache runs out", async () => {
    const cc = fakeCc(new Set());
    const t = 3_000_000_000;
    const before = await listPacks({ fetchFn: cc.fetchFn, now: () => t });
    const code = before.find((p) => p.price === 50)?.code as string;
    markEmpty(code, t + 1000);
    const after = await listPacks({ fetchFn: cc.fetchFn, now: () => t + 2000 });
    expect(after.find((p) => p.price === 50)?.code).not.toBe(code);
  });
});

describe("probeMachine", () => {
  it("says true for a transaction, false for empty, low or off, and unknown for anything else", async () => {
    const answer = (status: number, body: unknown) =>
      (async () => new Response(JSON.stringify(body), { status })) as unknown as typeof fetch;
    expect(await probeMachine("x", answer(200, { memo: "cc-1", transaction: "AAAA" }))).toBe(true);
    expect(await probeMachine("x", answer(500, { details: "Machine is empty" }))).toBe(false);
    expect(await probeMachine("x", answer(500, { details: "Machine is off" }))).toBe(false);
    expect(await probeMachine("x", answer(429, { error: "Too many requests" }))).toBeUndefined();
    expect(
      await probeMachine("x", (async () => {
        throw new Error("offline");
      }) as unknown as typeof fetch),
    ).toBeUndefined();
  });
});

describe("listPacks on mainnet", () => {
  it("never sends a pack request to Collector Crypt: it reads the list and decides by stock", async () => {
    const cc = fakeCc(new Set());
    const packs = await listPacks({ fetchFn: cc.fetchFn, now: () => 5_000_000_000, network: "mainnet" });
    expect(cc.probed).toEqual([]);
    expect(packs.length).toBeGreaterThan(0);
    expect(packs.every((p) => p.isPublic)).toBe(true);
    expect(packs.every((p) => p.price <= 250)).toBe(true);
  });

  it("drops a machine a rip found empty, then offers it again once the short memory has run out", async () => {
    const cc = fakeCc(new Set());
    const t = 6_000_000_000;
    const before = await listPacks({ fetchFn: cc.fetchFn, now: () => t, network: "mainnet" });
    const code = before[0]?.code as string;
    markEmpty(code, t + 100);
    const during = await listPacks({ fetchFn: cc.fetchFn, now: () => t + 1000, network: "mainnet" });
    expect(during.map((p) => p.code)).not.toContain(code);
    const after = await listPacks({ fetchFn: cc.fetchFn, now: () => t + 61_000, network: "mainnet" });
    expect(after.map((p) => p.code)).toContain(code);
    expect(cc.probed).toEqual([]);
  });

  it("devnet still probes", async () => {
    const cc = fakeCc(new Set());
    await listPacks({ fetchFn: cc.fetchFn, now: () => 7_000_000_000, network: "devnet" });
    expect(cc.probed.length).toBeGreaterThan(0);
  });
});

describe("listPacks offers only machines whose cards are Core", () => {
  it("drops a machine with a non-Core card and chooses the next candidate at that price", async () => {
    const cc = fakeCc(new Set());
    const before = await listPacks({ fetchFn: cc.fetchFn, now: () => 11_000_000_000 });
    const dropped = before.find((p) => p.price === 100)?.code;
    expect(dropped).toBeTruthy();
    const after = await listPacks({
      fetchFn: cc.fetchFn,
      now: () => 11_000_000_000 + 10 * 60_000,
      isCoreMachine: async (code) => code !== dropped,
    });
    expect(after.map((p) => p.code)).not.toContain(dropped);
    expect(after.find((p) => p.price === 100)?.code).not.toBe(dropped);
  });

  it("offers no pack at a price when no candidate there is Core, or can be read", async () => {
    const cc = fakeCc(new Set());
    const packs = await listPacks({
      fetchFn: cc.fetchFn,
      now: () => 12_000_000_000,
      isCoreMachine: async () => false,
    });
    expect(packs).toEqual([]);
  });

  it("does not probe a machine it already dropped for its cards", async () => {
    const cc = fakeCc(new Set());
    await listPacks({
      fetchFn: cc.fetchFn,
      now: () => 13_000_000_000,
      isCoreMachine: async (code) => code !== "onepiece_50",
    });
    expect(cc.probed).not.toContain("onepiece_50");
  });
});
