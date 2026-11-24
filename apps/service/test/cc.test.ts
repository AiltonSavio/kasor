import { describe, expect, it } from "vitest";
import { classifyQuoteFailure, createCollectorCrypt, parseBuybackExpiry } from "../src/cc";
import available from "./fixtures/available.json";
import errors from "./fixtures/errors.json";
import quoteFixture from "./fixtures/quote-custody.json";

const CARD = "4jSyN6uPxkWwEe42to8uinQ5Pj6R8ME2hyw4yq8rKM7h";
const CUSTODY = "4f1Ze79zgkrfKP8r9ApcRg17QsR5TWo3gPwP6drAwc1w";
const PROGRAM = "DApmD54mytd2rJ8G3Yj9bBj8fw14Acqp1NMq11BwjfTh";

type Call = { url: string; init?: RequestInit };

function fakeFetch(handler: (call: Call) => { status: number; body: unknown } | Error) {
  const calls: Call[] = [];
  const fetchFn = (async (url: string | URL | Request, init?: RequestInit) => {
    const call = { url: String(url), init };
    calls.push(call);
    const result = handler(call);
    if (result instanceof Error) throw result;
    return new Response(JSON.stringify(result.body), { status: result.status });
  }) as typeof fetch;
  return { fetchFn, calls };
}

const clock = () => {
  let now = 0;
  return {
    now: () => now,
    sleep: async (ms: number) => {
      now += ms;
    },
    slept: () => now,
  };
};

describe("buyback window", () => {
  it("takes the end of the window from buybackExpiresAt, rounded down to the second", async () => {
    const { fetchFn, calls } = fakeFetch(() => ({ status: 200, body: available.response }));
    const cc = createCollectorCrypt({ baseUrl: "https://cc.example/", fetch: fetchFn });
    const result = await cc.buybackWindow(CARD);
    expect(calls[0]?.url).toBe(`https://cc.example/api/buyback/available?nft=${CARD}`);
    // 2026-12-22T12:45:24.090Z
    expect(result).toEqual({ kind: "window", windowEnd: 1797943524n, price: 29_750_000n });
  });

  it("reports a Card with no buyback as such, and an API that fails as unreachable", async () => {
    const none = fakeFetch(() => ({ status: 200, body: errors.notAvailable.body }));
    expect(
      await createCollectorCrypt({ baseUrl: "https://cc.example", fetch: none.fetchFn }).buybackWindow(CARD),
    ).toEqual({
      kind: "no-buyback",
    });
    const down = fakeFetch(() => ({ status: 502, body: { error: "bad gateway" } }));
    const unreachable = await createCollectorCrypt({
      baseUrl: "https://cc.example",
      fetch: down.fetchFn,
    }).buybackWindow(CARD);
    expect(unreachable.kind).toBe("unreachable");
    const thrown = fakeFetch(() => new Error("connect ETIMEDOUT"));
    const result = await createCollectorCrypt({
      baseUrl: "https://cc.example",
      fetch: thrown.fetchFn,
    }).buybackWindow(CARD);
    expect(result).toMatchObject({ kind: "unreachable" });
  });

  it("refuses a buyback body whose expiry it cannot read", async () => {
    const odd = fakeFetch(() => ({
      status: 200,
      body: { available: true, amount: 1, buybackExpiresAt: "tomorrow" },
    }));
    const result = await createCollectorCrypt({
      baseUrl: "https://cc.example",
      fetch: odd.fetchFn,
    }).buybackWindow(CARD);
    expect(result.kind).toBe("unreachable");
  });

  it("parses an ISO expiry to unix seconds", () => {
    expect(parseBuybackExpiry("2026-12-22T13:06:34.000Z")).toBe(1797944794n);
    expect(parseBuybackExpiry("2026-12-22T13:06:34.999Z")).toBe(1797944794n);
    expect(parseBuybackExpiry("nope")).toBeNull();
  });
});

describe("requesting a Quote for a Custody", () => {
  it("asks with the Custody as the seller and the program as sellerProgram, and returns the quote", async () => {
    const { fetchFn, calls } = fakeFetch(() => ({ status: 200, body: quoteFixture.response }));
    const cc = createCollectorCrypt({ baseUrl: "https://cc.example", fetch: fetchFn });
    const result = await cc.requestQuote({ card: CARD, custody: CUSTODY, sellerProgram: PROGRAM });
    expect(calls[0]?.url).toBe("https://cc.example/api/buyback");
    expect(calls[0]?.init?.method).toBe("POST");
    expect(JSON.parse(String(calls[0]?.init?.body))).toEqual({
      playerAddress: CUSTODY,
      nftAddress: CARD,
      sellerProgram: PROGRAM,
    });
    expect(result.kind).toBe("quote");
    if (result.kind === "quote") {
      expect(result.quote.price).toBe("29750000");
      expect(result.quote.treasury).toBe("9ZSgA3PMjeAU8K6CWzgJ8oDnhZwwSgHZu6KP3X95t7Jq");
    }
  });

  it.each([
    [503, "INSUFFICIENT_FLOAT", "insufficient-float"],
    [409, "CARD_INVALID", "card-invalid"],
    [403, "NOT_OWNER", "not-owner"],
    [503, "QUOTE_SIGNER_MISMATCH", "signer-mismatch"],
  ] as const)("names a %s %s as %s", async (status, code, cause) => {
    const { fetchFn } = fakeFetch(() => ({ status, body: { error: `${code}: something` } }));
    const cc = createCollectorCrypt({ baseUrl: "https://cc.example", fetch: fetchFn });
    const result = await cc.requestQuote({ card: CARD, custody: CUSTODY, sellerProgram: PROGRAM });
    expect(result).toMatchObject({ kind: "unavailable", cause, status });
  });

  it("tells an API that is down from a request it rejected", () => {
    expect(classifyQuoteFailure(502, "<html>bad gateway</html>")).toBe("api-down");
    expect(classifyQuoteFailure(503, "upstream timeout")).toBe("api-down");
    expect(classifyQuoteFailure(0, "fetch failed")).toBe("api-down");
    expect(classifyQuoteFailure(429, "slow down")).toBe("rate-limited");
    expect(classifyQuoteFailure(400, JSON.stringify(errors.noMatchingNft.body))).toBe("rejected");
  });

  it("treats a network failure and an unreadable 200 as the API being down", async () => {
    const thrown = fakeFetch(() => new Error("connect ECONNREFUSED"));
    const cc = createCollectorCrypt({ baseUrl: "https://cc.example", fetch: thrown.fetchFn });
    expect(await cc.requestQuote({ card: CARD, custody: CUSTODY, sellerProgram: PROGRAM })).toMatchObject({
      kind: "unavailable",
      cause: "api-down",
    });
    const odd = fakeFetch(() => ({ status: 200, body: { success: true, quote: { price: "1" } } }));
    expect(
      await createCollectorCrypt({ baseUrl: "https://cc.example", fetch: odd.fetchFn }).requestQuote({
        card: CARD,
        custody: CUSTODY,
        sellerProgram: PROGRAM,
      }),
    ).toMatchObject({ kind: "unavailable", cause: "api-down" });
  });
});

describe("being gentle", () => {
  it("keeps a minimum gap between requests, one at a time", async () => {
    const time = clock();
    const { fetchFn, calls } = fakeFetch(() => ({ status: 200, body: available.response }));
    const cc = createCollectorCrypt({
      baseUrl: "https://cc.example",
      fetch: fetchFn,
      minGapMs: 1_000,
      now: time.now,
      sleep: time.sleep,
    });
    await Promise.all([cc.buybackWindow(CARD), cc.buybackWindow(CARD), cc.buybackWindow(CARD)]);
    expect(calls).toHaveLength(3);
    expect(time.slept()).toBe(2_000);
  });
});

describe("a bounded queue", () => {
  it("refuses requests beyond the queue's length instead of piling them up", async () => {
    const time = clock();
    const { fetchFn, calls } = fakeFetch(() => ({ status: 200, body: available.response }));
    const cc = createCollectorCrypt({
      baseUrl: "https://cc.example",
      fetch: fetchFn,
      minGapMs: 1_000,
      maxQueue: 2,
      now: time.now,
      sleep: time.sleep,
    });
    const results = await Promise.all([1, 2, 3, 4].map(() => cc.buybackWindow(CARD)));
    expect(results.map((r) => r.kind)).toEqual(["window", "window", "busy", "busy"]);
    expect(calls).toHaveLength(2);
    // once the queue has drained, requests are served again
    expect((await cc.buybackWindow(CARD)).kind).toBe("window");
  });

  it("answers a Quote request that finds the queue full as `busy`", async () => {
    const time = clock();
    const { fetchFn } = fakeFetch(() => ({ status: 200, body: quoteFixture.response }));
    const cc = createCollectorCrypt({
      baseUrl: "https://cc.example",
      fetch: fetchFn,
      maxQueue: 1,
      now: time.now,
      sleep: time.sleep,
    });
    const input = { card: CARD, custody: CUSTODY, sellerProgram: PROGRAM };
    const results = await Promise.all([cc.requestQuote(input), cc.requestQuote(input)]);
    expect(results[0].kind).toBe("quote");
    expect(results[1]).toMatchObject({ kind: "unavailable", cause: "busy" });
  });
});

describe("a Quote must be valid to be a Quote", () => {
  const bad: [string, Record<string, unknown>][] = [
    ["a price that is not a whole number", { price: "abc" }],
    ["a price with a decimal point", { price: "1.5" }],
    ["a negative price", { price: "-5" }],
    ["a price above u64", { price: "18446744073709551616" }],
    ["a quote id that is not a whole number", { quoteId: "x1" }],
    ["a marker that is not an address", { quoteMarker: "" }],
    ["a treasury that is not an address", { treasury: "not an address" }],
    ["a rent vault that is not an address", { rentVault: "0" }],
    ["a destination that is not an address", { destinationOwner: "nope" }],
    ["an expiry that is not a unix time", { expiresAt: 1.5 }],
  ];

  it.each(bad)("answers as no Quote for %s, never throws later", async (_name, override) => {
    const body = { ...quoteFixture.response, quote: { ...quoteFixture.response.quote, ...override } };
    const { fetchFn } = fakeFetch(() => ({ status: 200, body }));
    const cc = createCollectorCrypt({ baseUrl: "https://cc.example", fetch: fetchFn });
    expect(await cc.requestQuote({ card: CARD, custody: CUSTODY, sellerProgram: PROGRAM })).toMatchObject({
      kind: "unavailable",
    });
  });

  it("accepts the real Quote", async () => {
    const { fetchFn } = fakeFetch(() => ({ status: 200, body: quoteFixture.response }));
    const cc = createCollectorCrypt({ baseUrl: "https://cc.example", fetch: fetchFn });
    expect((await cc.requestQuote({ card: CARD, custody: CUSTODY, sellerProgram: PROGRAM })).kind).toBe(
      "quote",
    );
  });
});
