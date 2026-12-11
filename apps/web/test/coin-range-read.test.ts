// The browser's read of a coin's range: a definite answer is kept, a refusal that may pass in a minute is thrown, so
// the cache keeps the range it holds and reads again next time.
import { QueryClient } from "@tanstack/react-query";
import { afterEach, expect, it, vi } from "vitest";
import { coinRangeRead, getCoinRange, trendingCoinsRead } from "@/lib/data/coinRange";

const PUNCH = "NV2RYH954cTJ3ckFUpvfqaQXU4ARqqDH3562nFSpump";
const answer = (status: number, body: unknown) => async () => Response.json(body, { status });

afterEach(() => vi.unstubAllGlobals());

it("keeps CoinGecko's answer, and a refused address as its sentence", async () => {
  vi.stubGlobal("fetch", answer(200, { state: "unknown" }));
  expect(await getCoinRange(PUNCH)).toEqual({ state: "unknown" });
  vi.stubGlobal("fetch", answer(400, { error: "That is not a Solana address." }));
  expect(await getCoinRange("hello")).toEqual({ state: "failed", words: "That is not a Solana address." });
});

it("throws the limit's and CoinGecko's refusals, with their sentence", async () => {
  vi.stubGlobal("fetch", answer(429, { error: "Too many requests. Please wait 30 seconds and try again." }));
  await expect(getCoinRange(PUNCH)).rejects.toMatchObject({
    words: "Too many requests. Please wait 30 seconds and try again.",
  });
  vi.stubGlobal("fetch", async () => {
    throw new TypeError("fetch failed");
  });
  await expect(getCoinRange(PUNCH)).rejects.toMatchObject({
    words: "CoinGecko can't be read right now. Try again in a minute.",
  });
});

it("keeps a held range when a later read is refused", async () => {
  const client = new QueryClient();
  const measured = { state: "measured", worst: 0.45, typical: 0.99, best: 30 };
  vi.stubGlobal("fetch", answer(200, measured));
  await client.fetchQuery(coinRangeRead(PUNCH));
  vi.stubGlobal("fetch", answer(503, { error: "CoinGecko can't be read right now. Try again in a minute." }));
  await client.refetchQueries({ queryKey: coinRangeRead(PUNCH).queryKey });
  expect(client.getQueryData(coinRangeRead(PUNCH).queryKey)).toEqual(measured);
});

it("puts each chip's range in the cache with the trending list, so a tap on a chip draws at once", async () => {
  const client = new QueryClient();
  const range = { state: "measured", worst: 0.45, typical: 0.99, best: 30, holds: 648 };
  vi.stubGlobal("fetch", answer(200, { coins: [{ mint: PUNCH, symbol: "Punch", name: "Punch", range }] }));
  const coins = await client.fetchQuery(trendingCoinsRead());
  expect(coins.map((c) => c.symbol)).toEqual(["Punch"]);
  expect(client.getQueryData(coinRangeRead(PUNCH).queryKey)).toEqual(range);
});
