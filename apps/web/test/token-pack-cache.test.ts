import { afterEach, expect, it, vi } from "vitest";
import { newDataClient } from "@/lib/data/client";
import { mintIdentityRead, tokenFindRead, tokenPacksRead } from "@/lib/data/tokenPacks";
import { MINTS } from "./support/coingeckoFake";

afterEach(() => {
  vi.unstubAllGlobals();
});

it("a second pasted mint differing only in case never reuses the first destination", async () => {
  const client = newDataClient();
  const other = MINTS.mihao.replace("pump", "Pump");
  vi.stubGlobal("fetch", async (url: string) => {
    const query = new URL(url, "https://kasor.app").searchParams.get("q");
    return Response.json({ query, tokens: query === MINTS.mihao ? [{ mint: query }] : [] });
  });
  expect((await client.fetchQuery(tokenFindRead(MINTS.mihao))).tokens[0]?.mint).toBe(MINTS.mihao);
  expect((await client.fetchQuery(tokenFindRead(other))).tokens).toEqual([]);
  client.clear();
});

it("refreshes a held report when the oldest check reaches one minute, even if just fetched", async () => {
  const client = newDataClient();
  const query = tokenPacksRead(MINTS.mihao);
  vi.stubGlobal("fetch", async () => Response.json({ checkedAt: Date.now(), packs: [] }));
  const old = {
    token: { network: "mainnet" as const, mint: MINTS.mihao, name: "mihao", symbol: "mihao", decimals: 6 },
    checkedAt: Date.now() - 60000,
    packs: [],
    swapsLive: false,
    attribution: { text: "CoinGecko", url: "https://coingecko.com" },
  };
  client.setQueryData(query.queryKey, old);
  expect((await client.fetchQuery(query)).checkedAt).toBeGreaterThan(old.checkedAt);
  client.clear();
});

it("keeps equal tickers separate in one visit and rejects a stale reply for a different mint", async () => {
  const client = newDataClient();
  const first = MINTS.mihao;
  const second = first.replace("pump", "Pump");
  let stale = false;
  vi.stubGlobal("fetch", async (url: string) =>
    Response.json({
      network: "mainnet",
      symbol: "SAME",
      name: "Example",
      decimals: 6,
      mint: stale ? first : url.split("/").at(-1),
    }),
  );
  expect((await client.fetchQuery(mintIdentityRead(first))).mint).toBe(first);
  expect((await client.fetchQuery(mintIdentityRead(second))).mint).toBe(second);
  stale = true;
  await expect(client.fetchQuery({ ...mintIdentityRead(second), staleTime: 0 })).rejects.toMatchObject({
    code: "MISMATCH",
  });
  expect(client.getQueryData(mintIdentityRead(second).queryKey)?.mint).toBe(second);
  expect((await client.fetchQuery(mintIdentityRead(first))).mint).toBe(first);
  client.clear();
});
