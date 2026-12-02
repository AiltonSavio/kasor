import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { historyOf, type RpcTransaction, tradesFrom } from "../src/lib/pm/history";
import networks from "../src/lib/pm/networks.json";

/** Every transaction of devnet market EsFLs1f3… ("More than 300 packs" on 2026-12-01), as the RPC returned them. */
const recorded = JSON.parse(
  readFileSync(new URL("./fixtures/pm-history-EsFLs1f3.json", import.meta.url), "utf8"),
) as { market: string; transactions: RpcTransaction[] };
const MARKET = recorded.market;
const trades = tradesFrom(recorded.transactions, MARKET, networks.program);
const TRADERS = ["6EL3jU", "DCBeLU", "Rgo7Sc"];

describe("a market's trades, read from its swaps on chain (ticket 100)", () => {
  it("finds the nine swaps, oldest first, and skips the market's creation", () => {
    expect(trades).toHaveLength(9);
    expect(trades.map((t) => t.at)).toEqual([...trades.map((t) => t.at)].sort((a, b) => a - b));
  });
  it("reads who traded, which side, and the dollars paid in", () => {
    const first = trades[0];
    expect([first?.trader.slice(0, 6), first?.side, first?.kind, first?.usdc]).toEqual([
      "Rgo7Sc",
      "no",
      "buy",
      7_650_000,
    ]);
    expect(trades.map((t) => t.side)).toEqual(["no", "yes", "yes", "no", "yes", "yes", "yes", "yes", "yes"]);
    expect(new Set(trades.map((t) => t.trader.slice(0, 6)))).toEqual(new Set(TRADERS));
  });
  it("reads the shares each trade got from the trader's token balance, at a price between 0 and 1", () => {
    for (const t of trades) {
      expect(t.shares).toBeGreaterThan(t.usdc * 0.98);
      expect(t.yes).toBeGreaterThan(0);
      expect(t.yes).toBeLessThan(1);
    }
    // a No bought at the 50/50 seed fills a little above 50¢ for No, so Yes reads a little below
    expect(trades[0]?.yes).toBeGreaterThan(0.4);
    expect(trades[0]?.yes).toBeLessThan(0.5);
  });
});

describe("a market's statistics, activity and price line", () => {
  const last = trades.at(-1)?.at ?? 0;
  const history = historyOf(trades, { start: last - 86_400, seed: 0.5, now: { at: last + 60, yes: 0.7 } });
  it("adds up the volume, counts the traders and the trades of the last 24 hours", () => {
    expect(history.volume).toBe(67_650_000);
    expect(history.traders).toBe(3);
    expect(history.trades24h).toBe(9);
  });
  it("lists the activity newest first", () => {
    expect(history.activity[0]?.at).toBe(last);
    expect(history.activity.at(-1)?.usdc).toBe(7_650_000);
  });
  it("draws the line from the seed price at the start, through every trade, to the price now", () => {
    expect(history.line[0]).toEqual({ at: last - 86_400, yes: 0.5 });
    expect(history.line.slice(1, -1).map((p) => p.yes)).toEqual(trades.map((t) => t.yes));
    expect(history.line.at(-1)).toEqual({ at: last + 60, yes: 0.7 });
  });
});
