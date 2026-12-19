import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, expect, it } from "vitest";
import { NO_ROUTE, SwapBusy, SwapRefused } from "@/lib/tokenSwap";
import type { Market } from "@/lib/tokenVerdict";
import { tokenPayability } from "@/server/tokenPack/payable";

const BRS = "BRSxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx";
const BONK = "DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263";
const DEC_18_1907 = Date.parse("2026-12-18T19:07:00Z");

const folders: string[] = [];
afterEach(() => {
  for (const folder of folders.splice(0)) rmSync(folder, { recursive: true, force: true });
});

/**
 * BRS's page sells the $25 and $50 Pokémon Packs; BONK's the $50 one. CoinGecko prices BRS at $0.50 over a $51,150
 * market (selling $25 moves it 1/1024) and BONK at $0.25 over $204,700 ($50 moves it 1/2048). Jupiter answers as
 * `routes` says for each mint, and every quote asked is kept in `asked`.
 */
function world(
  file = join(folders[folders.push(mkdtempSync(join(tmpdir(), "payable-"))) - 1], "payable.json"),
) {
  let clock = DEC_18_1907;
  const pages = [
    { id: "brs-page", mint: BRS, packs: ["pokemon_50", "pokemon_25"] },
    { id: "bonk-page", mint: BONK, packs: ["pokemon_50"] },
  ];
  const routes: Record<string, "route" | "none" | "busy" | "impact"> = { [BRS]: "route", [BONK]: "route" };
  const asked: { mint: string; short: bigint; estimate: bigint }[] = [];
  const alerts: Record<string, unknown>[] = [];
  const prices = { down: false };
  const onSale = [
    { code: "pokemon_25", price: 25 },
    { code: "pokemon_50", price: 50 },
  ];
  const markets = new Map<string, Market>([
    [BRS, { symbol: "BRS", priceUsd: 0.5, decimals: 6, reserveUsd: 51_150 }],
    [BONK, { symbol: "BONK", priceUsd: 0.25, decimals: 5, reserveUsd: 204_700 }],
  ]);
  const keeper = () =>
    tokenPayability({
      file,
      now: () => clock,
      pages: () => pages,
      onSale: async () => onSale,
      markets: async () => {
        if (prices.down) throw new Error("CoinGecko is away");
        return markets;
      },
      quote: async ({ inputMint, short, estimate }) => {
        asked.push({ mint: inputMint, short, estimate });
        const route = routes[inputMint];
        if (route === "busy") throw new SwapBusy("The swap service is busy. Try again in a moment.");
        if (route === "none") throw new SwapRefused(NO_ROUTE);
        if (route === "impact")
          throw new SwapRefused("Selling this much would move its price 12.0%: too much to pay with.");
        return { mode: "ExactOut", spendMax: estimate, receiveMin: short, impact: 0.001, raw: {} };
      },
      alert: (line) => alerts.push(line),
    });
  return {
    keeper,
    pages,
    routes,
    asked,
    alerts,
    prices,
    onSale,
    markets,
    advance: (ms: number) => {
      clock += ms;
    },
    at: () => clock,
  };
}

it("asks for the cheapest Pack each published page sells, sized as a buyer's swap is", async () => {
  const w = world();
  await w.keeper().check();
  // $25 and 1/1024 of it at $0.50 is 50.048828125 BRS; $50 and 1/2048 of it at $0.25 is 200.09765625 BONK.
  expect(w.asked).toEqual([
    { mint: BRS, short: 25_000_000n, estimate: 50_048_829n },
    { mint: BONK, short: 50_000_000n, estimate: 20_009_766n },
  ]);
});

it("asks nothing for a page none of whose own Packs is on sale, since the page sells nothing", async () => {
  const w = world();
  w.pages[1] = { id: "bonk-page", mint: BONK, packs: ["pokemon_1000"] };
  const keeper = w.keeper();
  await keeper.check();
  expect(w.asked.map((ask) => ask.mint)).toEqual([BRS]);
  expect(keeper.unpayable(BONK)).toBeUndefined();
  expect(w.alerts).toEqual([]);
});

it("turns a token away before any quote where a buyer is: no market, or too thin a one", async () => {
  const w = world();
  const keeper = w.keeper();
  w.markets.delete(BRS);
  w.markets.set(BONK, { symbol: "BONK", priceUsd: 0.25, decimals: 5, reserveUsd: 100 });
  await keeper.check();
  expect(w.asked).toEqual([]);
  expect(keeper.unpayable(BRS)?.reason).toBe("No market trades it.");
  expect(keeper.unpayable(BONK)?.reason).toBe(
    "Its market holds $100.00. Selling about $75.00 of it would move the price 50.0%: too much to pay with.",
  );
  expect(w.alerts.map((a) => a.mint)).toEqual([BRS, BONK]);
});

it("says since when a token cannot pay, keeps that time while it stays so, and alerts once on the change", async () => {
  const w = world();
  const keeper = w.keeper();
  await keeper.check();
  expect(keeper.unpayable(BRS)).toBeUndefined();
  expect(w.alerts).toEqual([]);

  w.routes[BRS] = "none";
  w.advance(10 * 60_000);
  const lostAt = w.at();
  await keeper.check();
  expect(keeper.unpayable(BRS)).toEqual({ since: lostAt, price: 25, reason: NO_ROUTE });
  expect(keeper.unpayable(BONK)).toBeUndefined();
  expect(w.alerts).toEqual([
    {
      level: "error",
      msg: "token-unpayable",
      mint: BRS,
      day: "2026-12-18",
      page: "brs-page",
      symbol: "BRS",
      price: 25,
      reason: NO_ROUTE,
      since: new Date(lostAt).toISOString(),
    },
  ]);

  w.routes[BRS] = "impact";
  w.advance(10 * 60_000);
  await keeper.check();
  expect(keeper.unpayable(BRS)).toEqual({
    since: lostAt,
    price: 25,
    reason: "Selling this much would move its price 12.0%: too much to pay with.",
  });
  expect(w.alerts).toHaveLength(1);

  w.routes[BRS] = "route";
  w.advance(10 * 60_000);
  await keeper.check();
  expect(keeper.unpayable(BRS)).toBeUndefined();

  w.routes[BRS] = "none";
  w.advance(10 * 60_000);
  await keeper.check();
  expect(keeper.unpayable(BRS)?.since).toBe(w.at());
  expect(w.alerts).toHaveLength(2);
});

it("learns nothing from a busy swap service or an unread price", async () => {
  const w = world();
  const keeper = w.keeper();
  w.routes[BRS] = "none";
  await keeper.check();
  const since = keeper.unpayable(BRS)?.since;
  w.routes[BRS] = "busy";
  w.advance(10 * 60_000);
  await keeper.check();
  expect(keeper.unpayable(BRS)?.since).toBe(since);
  w.routes[BRS] = "route";
  w.prices.down = true;
  w.asked.length = 0;
  await keeper.check();
  expect(w.asked).toEqual([]);
  expect(keeper.unpayable(BRS)?.since).toBe(since);
  expect(w.alerts).toHaveLength(1);
});

it("keeps what it knew while nothing is on sale at all", async () => {
  const w = world();
  const keeper = w.keeper();
  w.routes[BRS] = "none";
  await keeper.check();
  w.onSale.length = 0;
  w.asked.length = 0;
  await keeper.check();
  expect(w.asked).toEqual([]);
  expect(keeper.unpayable(BRS)?.reason).toBe(NO_ROUTE);
});

it("checks no token without a published page, and forgets one whose page is gone", async () => {
  const w = world();
  const keeper = w.keeper();
  w.routes[BRS] = "none";
  await keeper.check();
  w.pages.splice(0, 1);
  w.asked.length = 0;
  w.advance(10 * 60_000);
  await keeper.check();
  expect(w.asked.map((q) => q.mint)).toEqual([BONK]);
  expect(keeper.unpayable(BRS)).toBeUndefined();
  expect(w.alerts).toHaveLength(1);
});

it("keeps since when across a restart, without alerting again", async () => {
  const w = world();
  w.routes[BRS] = "none";
  await w.keeper().check();
  const since = w.at();
  w.advance(10 * 60_000);
  const restarted = w.keeper();
  expect(restarted.unpayable(BRS)?.since).toBe(since);
  await restarted.check();
  expect(restarted.unpayable(BRS)?.since).toBe(since);
  expect(w.alerts).toHaveLength(1);
});
