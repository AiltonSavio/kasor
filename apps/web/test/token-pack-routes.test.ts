import { describe, expect, it } from "vitest";
import { createRouteReader, MAX_ROUTE_QUOTES } from "@/server/tokenPack/routes";

// FROG trades in one shallow pool holding $10,000 at $0.001. Buying moves its price by usdc / (5,000 + usdc): $25 moves
// it 0.5%, $170 3.3%, $510 9.3%, past the 5% a swap may move it. The routes are checked at the sale sizes of the Packs
// Ana could open (base units of USDC, rising) and say how far they reach.
const NOW = Date.parse("2026-12-11T12:00:00Z");
const USDC = 1_000_000n;
const FROG = "FRoG5kJpPq8pump111111111111111111111111111";
const SIZES = [17n, 25n, 42n, 170n, 510n].map((d) => d * USDC);

type Answer = { status: number; body: unknown };

function shallowPool(options: { busy?: boolean; impactAt?: (usd: number) => number } = {}) {
  const asked: bigint[] = [];
  const impactOf = options.impactAt ?? ((usd: number) => usd / (5_000 + usd));
  const get = async (url: string): Promise<Answer> => {
    const q = new URL(url).searchParams;
    expect(q.get("inputMint")).toBe("EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v");
    expect(q.get("outputMint")).toBe(FROG);
    expect(q.get("swapMode")).toBe("ExactIn");
    const usdc = BigInt(q.get("amount") ?? "0");
    asked.push(usdc);
    if (options.busy) return { status: 429, body: {} };
    const usd = Number(usdc) / 1e6;
    const impact = impactOf(usd);
    const out = BigInt(Math.floor((usd / 0.001) * (1 - impact) * 1e6));
    return {
      status: 200,
      body: {
        inputMint: q.get("inputMint"),
        outputMint: q.get("outputMint"),
        swapMode: "ExactIn",
        routePlan: [
          { swapInfo: { inputMint: q.get("inputMint"), outputMint: q.get("outputMint") }, percent: 100 },
        ],
        inAmount: String(usdc),
        outAmount: String(out),
        otherAmountThreshold: String((out * 99n) / 100n),
        priceImpactPct: String(impact),
      },
    };
  };
  return { get, asked };
}

describe("how far FROG's routes reach", () => {
  it("passes up to $170 and refuses $510, naming the price move", async () => {
    const pool = shallowPool();
    const reach = await createRouteReader({ get: pool.get, now: () => NOW })(FROG, SIZES);
    expect(reach).toMatchObject({
      kind: "checked",
      at: NOW,
      upTo: 170n * USDC,
      refused: {
        usdc: 510n * USDC,
        reason: "Buying this much would move its price 9.3%: too much to swap into.",
      },
      quotes: expect.arrayContaining([expect.objectContaining({ usdc: 17n * USDC, impact: 17 / 5_017 })]),
    });
  });

  it("asks once per halving, not once per size: the smallest first, then a binary search", async () => {
    const pool = shallowPool();
    const many = Array.from({ length: 40 }, (_, i) => BigInt(i + 1) * 20n * USDC);
    const reach = await createRouteReader({ get: pool.get, now: () => NOW })(FROG, many);
    expect(pool.asked[0]).toBe(20n * USDC);
    expect(pool.asked.length).toBeLessThanOrEqual(1 + Math.ceil(Math.log2(40)));
    expect(reach).toMatchObject({ upTo: 260n * USDC, refused: { usdc: 280n * USDC } });
  });

  it("takes a route that moves the price exactly 5% and refuses one past it", async () => {
    const at = (impact: number) =>
      createRouteReader({ get: shallowPool({ impactAt: () => impact }).get, now: () => NOW })(FROG, [
        25n * USDC,
      ]);
    expect(await at(0.05)).toMatchObject({ upTo: 25n * USDC });
    expect(await at(0.0501)).toMatchObject({ upTo: 0n, refused: { usdc: 25n * USDC } });
  });

  it("asks no more than its cap however many sizes it is given", async () => {
    const pool = shallowPool({ impactAt: () => 0.001 });
    const sizes = Array.from({ length: 10_000 }, (_, i) => BigInt(i + 1) * USDC);
    await createRouteReader({ get: pool.get, now: () => NOW })(FROG, sizes);
    expect(pool.asked.length).toBeLessThanOrEqual(MAX_ROUTE_QUOTES);
  });
});

describe("the routes' cache", () => {
  it("answers again for under a minute without asking Jupiter, then asks afresh", async () => {
    const pool = shallowPool();
    let now = NOW;
    const read = createRouteReader({ get: pool.get, now: () => now });
    await read(FROG, SIZES);
    const first = pool.asked.length;
    now += 59_999;
    expect(await read(FROG, SIZES)).toMatchObject({ at: NOW });
    expect(pool.asked).toHaveLength(first);
    now += 1;
    expect(await read(FROG, SIZES)).toMatchObject({ at: now });
    expect(pool.asked.length).toBeGreaterThan(first);
  });

  it("shares one check between Players asking at once", async () => {
    const pool = shallowPool();
    const read = createRouteReader({ get: pool.get, now: () => NOW });
    await Promise.all([read(FROG, SIZES), read(FROG, SIZES)]);
    const once = shallowPool();
    await createRouteReader({ get: once.get, now: () => NOW })(FROG, SIZES);
    expect(pool.asked).toHaveLength(once.asked.length);
  });

  it("says busy when Jupiter turns it away, and keeps nothing so the next look asks again", async () => {
    const busy = shallowPool({ busy: true });
    const read = createRouteReader({ get: busy.get, now: () => NOW });
    expect(await read(FROG, SIZES)).toEqual({ kind: "busy" });
    expect(await read(FROG, SIZES)).toEqual({ kind: "busy" });
    expect(busy.asked).toHaveLength(2);
  });
});

it("never counts an incomplete or mismatched quote as a route for the Pack", async () => {
  const { get } = shallowPool();
  for (const change of [
    { priceImpactPct: "NaN" },
    { priceImpactPct: "" },
    { otherAmountThreshold: "0" },
    { otherAmountThreshold: "999999999999" },
    { inAmount: "1000000" },
    { outputMint: "So11111111111111111111111111111111111111112" },
    { inputMint: FROG },
    { swapMode: "ExactOut" },
    { routePlan: [] },
  ]) {
    const read = createRouteReader({
      get: async (url) => {
        const answer = await get(url);
        return { status: 200, body: { ...(answer.body as object), ...change } };
      },
    });
    expect(await read(FROG, [25n * USDC]), JSON.stringify(change)).not.toMatchObject({ upTo: 25n * USDC });
  }
});

it("quotes a $25 Pack directly and refuses a $500 sale in the same shallow market", async () => {
  const pool = shallowPool();
  const read = createRouteReader({ get: pool.get });
  const reach = await read(FROG, [25n * USDC, 500n * USDC], [25n * USDC]);
  expect(reach).toMatchObject({ kind: "checked", upTo: 25n * USDC, refused: { usdc: 500n * USDC } });
});

it("retries a successful response missing a required field on the next check", async () => {
  const pool = shallowPool();
  const read = createRouteReader({
    get: async (url) => {
      const answer = await pool.get(url);
      if (pool.asked.length === 1) delete (answer.body as Record<string, unknown>).priceImpactPct;
      return answer;
    },
  });
  expect(await read(FROG, [25n * USDC])).toEqual({ kind: "busy" });
  expect(await read(FROG, [25n * USDC])).toMatchObject({ upTo: 25n * USDC });
});

it("checks intermediate sales even when larger Pack prices pass", async () => {
  const pool = shallowPool({ impactAt: (size) => (size === 42 ? 0.06 : 0.001) });
  const read = createRouteReader({ get: pool.get });
  expect(await read(FROG, SIZES, [25n * USDC, 170n * USDC])).toMatchObject({
    upTo: 25n * USDC,
    refused: { usdc: 42n * USDC },
  });
});

it("continues a large catalogue on the next check without claiming untested sales", async () => {
  const pool = shallowPool({ impactAt: () => 0.001 });
  const read = createRouteReader({ get: pool.get });
  const sizes = Array.from({ length: 16 }, (_, i) => BigInt(i + 1) * USDC);
  const first = await read(FROG, sizes, [2n * USDC, 10n * USDC]);
  expect(pool.asked.length).toBeLessThanOrEqual(MAX_ROUTE_QUOTES);
  expect(first).toMatchObject({ incomplete: true });
  expect(await read(FROG, sizes, [2n * USDC, 10n * USDC])).toMatchObject({ upTo: 16n * USDC });
  expect(new Set(pool.asked)).toEqual(new Set(sizes));
});
