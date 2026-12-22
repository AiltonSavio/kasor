import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { checkedInStock } from "@/server/packSplit/packStock";
import type { StockValues } from "@/server/packSplit/pricing";
import { PACK_STOCK_PATH, stockSource } from "@/server/stockSource";

const recorded = checkedInStock("devnet", "pokemon_25");
if (!recorded) throw new Error("pokemon_25 has no recorded reading");
const newer: StockValues = { ...recorded, date: "2099-01-01" };
const older: StockValues = { ...recorded, date: "2000-01-01" };

const originAnswering = (body: unknown, status = 200) => {
  const asked: string[] = [];
  return {
    asked,
    fetch: async (request: Request) => {
      asked.push(new URL(request.url).pathname);
      return new Response(JSON.stringify(body), { status });
    },
  };
};

describe("the Worker reads the stock the Node server behind it read", () => {
  it("serves the origin's reading when it is newer than the recorded one, and the recorded one otherwise", async () => {
    const origin = originAnswering({ pokemon_25: newer, onepiece_250: newer });
    const source = await stockSource(origin);
    expect(origin.asked).toEqual([PACK_STOCK_PATH]);
    expect(source.stock("pokemon_25")).toEqual(newer);
    expect(source.stock("onepiece_250")).toEqual(newer);

    const behind = await stockSource(originAnswering({ pokemon_25: older }));
    expect(behind.stock("pokemon_25")).toBe(recorded);
  });

  it("falls back to the recorded readings when the origin refuses or cannot be reached", async () => {
    expect((await stockSource(originAnswering({}, 503))).stock("pokemon_25")).toBe(recorded);
    const down = {
      fetch: async (): Promise<Response> => {
        throw new Error("tunnel down");
      },
    };
    expect((await stockSource(down)).stock("pokemon_25")).toBe(recorded);
  });
});

describe("the Node server that reads stock serves its keeper's readings", () => {
  const KEY = Symbol.for("kasor.stockKeeper");
  afterEach(() => {
    delete (globalThis as Record<symbol, unknown>)[KEY];
    vi.resetModules();
  });

  it("refreshes stock independently on a devnet origin with no Split signer", async () => {
    vi.doMock("@/server/packs", () => ({ openPacks: async () => [] }));
    const { openSplitDeps, startSplitRunner } = await import("@/server/packSplit/runtime");
    const dir = mkdtempSync(join(tmpdir(), "stock-origin-"));
    try {
      const file = join(dir, "stock.json");
      writeFileSync(file, JSON.stringify({ pokemon_25: newer }));
      const env = { PACK_STOCK_FILE: file, NODE_ENV: "production" } as const;
      await startSplitRunner(env);
      expect(openSplitDeps(env)).toBeUndefined();
      expect((await stockSource()).stock("pokemon_25")).toEqual(newer);
      const { splitPrices } = await import("@/server/packSplit/runtime");
      expect(await splitPrices("no-such-pack")).toEqual({ questions: [], stock: undefined, open: false });
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("to the routes, which Next loads apart from the startup code that starts the keeper, and to the Worker", async () => {
    const asked: string[] = [];
    const keeper = {
      stock: (code: string) => (code === "onepiece_250" ? newer : undefined),
      stale: (code: string) => void asked.push(code),
      codes: () => ["onepiece_250"],
    };
    (await import("@/server/stockSource")).serveStockFrom(keeper);

    vi.resetModules();
    const route = await import("@/server/stockSource");
    const source = await route.stockSource(undefined);
    expect(source.stock("onepiece_250")).toBe(newer);
    source.stale("onepiece_250");
    expect(asked).toEqual(["onepiece_250"]);
    expect(Object.keys(route.stockReadings())).toContain("onepiece_250");
    expect(route.stockReadings().onepiece_250).toBe(newer);
  });
});
