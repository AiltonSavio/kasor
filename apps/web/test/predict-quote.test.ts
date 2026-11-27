import { beforeEach, describe, expect, it, vi } from "vitest";
import { fetchQuote } from "../src/lib/predict/client";
import { parseQuoteQuery, quoteFor, resetQuoteState } from "../src/server/predictQuote";
import build from "./fixtures/predict-order-build-full.json";

const OWNER = "Hk8L4ScWRYhtEbTcZDVfPwuAA1hqQaK7ShqH2ZKEShab";
const res = (status: number, body: unknown) => new Response(JSON.stringify(body), { status });
const query = { marketId: "POLY-7260384-0", side: "yes" as const, amount: 5_000_000n };

beforeEach(() => resetQuoteState());

describe("the quote asked for before the Loan", () => {
  it("without a configured owner, says no quote is available and calls nothing", async () => {
    const fetchFn = vi.fn();
    const out = await quoteFor(query, {
      owner: undefined,
      fetch: fetchFn as never,
      sleep: async () => {},
      now: () => 1,
    });
    expect(out).toEqual({ available: false });
    expect(fetchFn).not.toHaveBeenCalled();
  });

  it("builds the order for the configured owner and returns the build's own figures", async () => {
    const fetchFn = vi.fn(async () => res(200, build));
    const out = await quoteFor(query, {
      owner: OWNER,
      fetch: fetchFn as never,
      sleep: async () => {},
      now: () => 1,
    });
    expect(out).toEqual({
      available: true,
      contractsMicro: build.order.contractsMicro,
      payoutUsd: build.order.payoutUsd,
      feeUsd: build.order.estimatedTotalFeeUsd,
      costUsd: build.order.orderCostUsd,
    });
    const [, init] = fetchFn.mock.calls[0] as unknown as [string, RequestInit];
    expect(JSON.parse(init.body as string)).toMatchObject({
      ownerPubkey: OWNER,
      marketId: query.marketId,
      isYes: true,
      isBuy: true,
      depositAmount: "5000000",
    });
  });

  it("can never return a transaction, an account or an id to the browser", async () => {
    const out = await quoteFor(query, {
      owner: OWNER,
      fetch: (async () => res(200, build)) as never,
      sleep: async () => {},
      now: () => 1,
    });
    const text = JSON.stringify(out);
    expect(text).not.toContain(build.transaction);
    expect(Object.keys(out).sort()).toEqual([
      "available",
      "contractsMicro",
      "costUsd",
      "feeUsd",
      "payoutUsd",
    ]);
    for (const secret of [
      build.order.orderPubkey,
      build.order.positionPubkey,
      build.order.orderAtaPubkey,
      build.externalOrderId,
      OWNER,
    ]) {
      expect(text).not.toContain(secret);
    }
  });

  it("says no quote is available when the API refuses, and tells why in one word", async () => {
    const out = await quoteFor(query, {
      owner: OWNER,
      fetch: (async () => res(400, { code: "INSUFFICIENT_FUNDS" })) as never,
      sleep: async () => {},
      now: () => 1,
    });
    expect(out).toEqual({ available: false, reason: "not-enough-usdc" });
  });

  it("keeps a quote for 30 seconds and asks the API once for the same question", async () => {
    const fetchFn = vi.fn(async () => res(200, build));
    let t = 100;
    const deps = { owner: OWNER, fetch: fetchFn as never, sleep: async () => {}, now: () => t };
    await quoteFor(query, deps);
    t = 129;
    await quoteFor(query, deps);
    expect(fetchFn).toHaveBeenCalledTimes(1);
    t = 131;
    await quoteFor(query, deps);
    expect(fetchFn).toHaveBeenCalledTimes(2);
    await quoteFor({ ...query, amount: 6_000_000n }, deps);
    expect(fetchFn).toHaveBeenCalledTimes(3);
  });

  it("does not keep a failed read: a quote that could not be asked for is asked for again at once", async () => {
    let calls = 0;
    const fetchFn = vi.fn(async () => {
      calls++;
      if (calls === 1) throw new Error("network down");
      return res(200, build);
    });
    const deps = { owner: OWNER, fetch: fetchFn as never, sleep: async () => {}, now: () => 1 };
    expect(await quoteFor(query, deps)).toMatchObject({ available: false });
    expect(await quoteFor(query, deps)).toMatchObject({ available: true });
    expect(fetchFn).toHaveBeenCalledTimes(2);
  });

  it("spaces its calls to the API at least two seconds apart", async () => {
    const sleeps: number[] = [];
    let t = 0;
    const deps = {
      owner: OWNER,
      fetch: (async () => res(200, build)) as never,
      sleep: async (ms: number) => {
        sleeps.push(ms);
        t += ms;
      },
      now: () => 1,
      clock: () => t,
    };
    await quoteFor(query, deps);
    await quoteFor({ ...query, amount: 7_000_000n }, deps);
    expect(sleeps.some((ms) => ms >= 2_000)).toBe(true);
  });
});

describe("what the quote route accepts", () => {
  const q = (s: string) => parseQuoteQuery(new URL(`http://x/api/predict/quote?${s}`));
  it("a market, a side and an amount between $5 and $10,000", () => {
    expect(q("marketId=POLY-7260384-0&side=no&amount=5000000")).toEqual({
      marketId: "POLY-7260384-0",
      side: "no",
      amount: 5_000_000n,
    });
  });
  it("refuses anything else", () => {
    expect(q("marketId=POLY-1&side=yes&amount=4999999")).toBeUndefined();
    expect(q("marketId=POLY-1&side=yes&amount=99999999999")).toBeUndefined();
    expect(q("marketId=POLY-1&side=maybe&amount=5000000")).toBeUndefined();
    expect(q("marketId=../../etc&side=yes&amount=5000000")).toBeUndefined();
    expect(q("marketId=&side=yes&amount=5000000")).toBeUndefined();
    expect(q("side=yes&amount=5000000")).toBeUndefined();
    expect(q("marketId=POLY-1&side=yes&amount=5e6")).toBeUndefined();
  });
});

describe("the browser's quote", () => {
  it("reads the figures as exact numbers", async () => {
    const body = {
      available: true,
      contractsMicro: "5520000",
      payoutUsd: "5520000",
      feeUsd: "126302",
      costUsd: "4996548",
    };
    const out = await fetchQuote({ marketId: "m", side: "yes", amount: 5_000_000n }, (async () =>
      res(200, body)) as never);
    expect(out).toEqual({
      contractsMicro: 5_520_000n,
      payoutUsd: 5_520_000n,
      feeUsd: 126_302n,
      costUsd: 4_996_548n,
    });
  });
  it("is undefined when no quote is available or the route fails, so the screen falls back", async () => {
    expect(
      await fetchQuote({ marketId: "m", side: "yes", amount: 5_000_000n }, (async () =>
        res(200, { available: false })) as never),
    ).toBeUndefined();
    expect(
      await fetchQuote({ marketId: "m", side: "yes", amount: 5_000_000n }, (async () =>
        res(500, {})) as never),
    ).toBeUndefined();
    expect(
      await fetchQuote({ marketId: "m", side: "yes", amount: 5_000_000n }, (async () => {
        throw new Error("offline");
      }) as never),
    ).toBeUndefined();
  });
});
