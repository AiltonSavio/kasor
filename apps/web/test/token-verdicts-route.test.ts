import { afterEach, describe, expect, it, vi } from "vitest";
import { createCoinGecko } from "@/server/coingecko";
import { createVerdictsRoute } from "@/server/tokenVerdictsRoute";
import { coinGeckoFake } from "./support/coingeckoFake";

const RECORDED_AT = Date.parse("2026-12-02T02:44:35Z");
const ANA = "6YydC5X7HdL6rSEZ4SXD8cj3qTHL2QNtR51mYXRoSXdA";
const emptyWallet = async (
  method: string,
  _params?: unknown[],
): Promise<{ context: { slot: number }; value: unknown }> => ({
  context: { slot: 1 },
  value: method === "getBalance" ? 0 : [],
});

function route(
  over: { keys?: { pro?: string; demo?: string }; perMinute?: number; rpc?: typeof emptyWallet } = {},
) {
  const fake = coinGeckoFake();
  return createVerdictsRoute({
    coingecko: () =>
      createCoinGecko({ keys: over.keys ?? { demo: "d" }, fetch: fake.fetch, now: () => RECORDED_AT }),
    rpc: over.rpc ?? emptyWallet,
    now: () => RECORDED_AT,
    perMinute: over.perMinute ?? 10,
  });
}

const ask = (handler: ReturnType<typeof route>, query: string, ip = "1.2.3.4") =>
  handler(
    new Request(`http://localhost/api/tokens/verdicts?${query}`, { headers: { "x-forwarded-for": ip } }),
  );

afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

describe("GET /api/tokens/verdicts", () => {
  it("answers a wallet and an amount due with the verdicts, in the asked currency", async () => {
    const res = await ask(route(), `wallet=${ANA}&due=20200000&currency=BRL&locale=pt-BR`);
    expect(res.status).toBe(200);
    expect(res.headers.get("cache-control")).toBe("no-store");
    expect(await res.json()).toMatchObject({
      wallet: ANA,
      short: "20200000",
      gap: "R$ 112,92",
      currency: "brl",
    });
  });

  it("covers the whole amount with a token when asked, whatever USDC the wallet holds", async () => {
    const holds = async (method: string, params?: unknown[]) => ({
      context: { slot: 1 },
      value:
        method === "getBalance"
          ? 0
          : (params?.[1] as { programId: string } | undefined)?.programId.startsWith("Tokenz")
            ? []
            : [
                {
                  account: {
                    data: {
                      parsed: {
                        info: {
                          mint: "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v",
                          state: "initialized",
                          tokenAmount: { amount: "9000000", decimals: 6 },
                        },
                      },
                    },
                  },
                },
              ],
    });
    const gap = await ask(route({ rpc: holds }), `wallet=${ANA}&due=6950000`);
    expect(await gap.json()).toMatchObject({ short: "0" });
    const whole = await ask(route({ rpc: holds }), `wallet=${ANA}&due=6950000&cover=whole`);
    expect(await whole.json()).toMatchObject({ usdcHeld: "9000000", short: "6950000" });
  });

  it("shows dollars when no currency or locale is asked", async () => {
    const res = await ask(route(), `wallet=${ANA}&due=1000000`);
    expect(await res.json()).toMatchObject({ gap: "$1.00", currency: "usd" });
  });

  it("refuses a wallet that is not an address, an amount that is not whole USDC base units, or an unknown currency", async () => {
    const notAWallet = "That is not a Solana wallet address.";
    const badAmount = "The amount due must be whole USDC base units, at most 100,000 USDC.";
    const badCurrency = "That currency is not one CoinGecko prices.";
    for (const [query, error] of [
      ["wallet=nope&due=1", notAWallet],
      [`wallet=${ANA}`, badAmount],
      [`wallet=${ANA}&due=-5`, badAmount],
      [`wallet=${ANA}&due=1.5`, badAmount],
      [`wallet=${ANA}&due=100000000001`, badAmount],
      [`wallet=${ANA}&due=1&currency=btc`, badCurrency],
    ]) {
      const res = await ask(route(), query);
      expect(res.status, query).toBe(400);
      expect(await res.json(), query).toEqual({ error });
    }
  });

  it("falls back to en-US for a locale it cannot use", async () => {
    const res = await ask(route(), `wallet=${ANA}&due=1000000&locale=not_a_locale!`);
    expect(res.status).toBe(200);
  });

  it("says token prices can't be read when CoinGecko has no key or refuses both", async () => {
    const res = await ask(route({ keys: {} }), `wallet=${ANA}&due=1000000`);
    expect(res.status).toBe(503);
    expect(await res.json()).toEqual({
      error: "Token prices can't be read right now. Try again in a minute.",
    });
  });

  it("says the wallet can't be read when Solana RPC fails", async () => {
    const res = await ask(
      route({
        rpc: async () => {
          throw new Error("rpc down");
        },
      }),
      `wallet=${ANA}&due=1000000`,
    );
    expect(res.status).toBe(502);
    expect(await res.json()).toEqual({
      error: "This wallet's tokens can't be read right now. Try again in a minute.",
    });
  });

  it("on a devnet build with no MAINNET_RPC_URL, says this server can't read wallets and asks no RPC", async () => {
    vi.resetModules();
    vi.stubEnv("NEXT_PUBLIC_NETWORK", undefined);
    vi.stubEnv("MAINNET_RPC_URL", undefined);
    const fetchSpy = vi.spyOn(globalThis, "fetch");
    const { GET } = await import("@/app/api/tokens/verdicts/route");
    const res = await GET(new Request(`http://localhost/api/tokens/verdicts?wallet=${ANA}&due=1000000`));
    expect(res.status).toBe(503);
    expect(await res.json()).toEqual({ error: "This server can't read wallet tokens." });
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it("limits each address to a few asks a minute", async () => {
    const handler = route({ perMinute: 2 });
    expect((await ask(handler, `wallet=${ANA}&due=1`)).status).toBe(200);
    expect((await ask(handler, `wallet=${ANA}&due=1`)).status).toBe(200);
    const third = await ask(handler, `wallet=${ANA}&due=1`);
    expect(third.status).toBe(429);
    expect(third.headers.get("retry-after")).toBe("60");
    expect((await ask(handler, `wallet=${ANA}&due=1`, "5.6.7.8")).status).toBe(200);
  });
});
it("separates empty creator holdings from an unreadable wallet without a payment amount", async () => {
  const query = `wallet=${ANA}&view=holdings`;
  expect(await (await ask(route(), query)).json()).toMatchObject({ wallet: ANA, tokens: [] });
  expect((await ask(route({ rpc: async () => ({ context: { slot: 1 }, value: null }) }), query)).status).toBe(
    502,
  );
});

it.each([
  ["getBalance", undefined],
  ["getTokenAccountsByOwner", undefined],
] as const)("rejects incomplete payment data from %s (%j)", async (bad, value) => {
  const rpc = async (method: string) =>
    method === bad ? { context: { slot: 1 }, value } : emptyWallet(method);
  const res = await ask(route({ rpc }), `wallet=${ANA}&due=25000000`);
  expect(res.status).toBe(502);
  expect((await res.json()).error).toContain("tokens can't be read");
});

it("includes the page mint even as the 91st holding", async () => {
  const entries = Array.from({ length: 91 }, (_, i) => ({
    account: {
      data: {
        parsed: {
          info: { mint: i === 90 ? ANA : `other${i}`, tokenAmount: { amount: "1000000", decimals: 6 } },
        },
      },
    },
  }));
  const rpc = async (method: string) => ({
    context: { slot: 1 },
    value: method === "getBalance" ? 0 : entries,
  });
  const res = await ask(route({ rpc }), `wallet=${ANA}&due=25000000&mint=${ANA}`);
  expect(res.status).toBe(200);
  const report = await res.json();
  expect(report.tokens).toHaveLength(90);
  expect(report.notListed).toBe(1);
  expect(report.tokens).toContainEqual(expect.objectContaining({ mint: ANA }));
});

it("reports SOL kept for fees on the SOL page", async () => {
  const rpc = async (method: string) =>
    method === "getBalance" ? { context: { slot: 1 }, value: 1000000 } : emptyWallet(method);
  const res = await ask(
    route({ rpc }),
    `wallet=${ANA}&due=25000000&mint=So11111111111111111111111111111111111111112`,
  );
  expect(await res.json()).toMatchObject({ solReserved: true, tokens: [] });
});

const holding = (mint: string, decimals: number) => ({
  account: { data: { parsed: { info: { mint, tokenAmount: { amount: "1000000", decimals } } } } },
});
const withAccounts = (entries: unknown[]) =>
  route({
    rpc: async (method, params) => ({
      context: { slot: 1 },
      value:
        method === "getBalance"
          ? 0
          : (params?.[1] as { programId: string } | undefined)?.programId.startsWith("Tokenz")
            ? []
            : entries,
    }),
  });
it.each([{}, { account: { data: { parsed: { info: { mint: ANA, tokenAmount: { amount: "1" } } } } } }])(
  "keeps valid payment holdings alongside an unreadable account %j",
  async (bad) => {
    const res = await ask(withAccounts([bad, holding(ANA, 6)]), `wallet=${ANA}&due=25000000&mint=${ANA}`);
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({
      incomplete: true,
      notListed: 0,
      tokens: [{ mint: ANA, amount: "1000000" }],
    });
  },
);
it.each([
  [ANA, 0],
  ["EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v", 6],
] as const)("reports excluded page holding %s as held but unable to pay", async (mint, decimals) => {
  const res = await ask(withAccounts([holding(mint, decimals)]), `wallet=${ANA}&due=25000000&mint=${mint}`);
  expect(await res.json()).toMatchObject({
    tokens: [{ mint, decimals, verdict: "cant-pay", reason: expect.any(String) }],
  });
});

it("answers the tokens a wallet holds for My tokens, with no amount due, and a wallet that can't be read with 502", async () => {
  const query = `wallet=${ANA}&view=held`;
  const res = await ask(route(), query);
  expect(res.status).toBe(200);
  expect(await res.json()).toMatchObject({ wallet: ANA, tokens: [], notRead: 0 });
  expect((await ask(route({ rpc: async () => ({ context: { slot: 1 }, value: null }) }), query)).status).toBe(
    502,
  );
});
