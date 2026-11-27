import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { selectChoices } from "../src/lib/predict/markets";
import { MIN_GAP_SECONDS } from "../src/lib/predict/rule";
import type { StoredBet } from "../src/lib/predict/store";
import { gapSecondsFor, shortSeriesFor } from "../src/lib/predict/switches";
import { readBetState, runBet } from "../src/lib/predictRun";

// The slimmed lists our /api/predict/events served at 22:28 UTC on 25 Nov 2026: Polymarket's 5- and 15-minute Up-or-Down series among them.
const feed = JSON.parse(
  readFileSync(new URL("./fixtures/predict-feed-2026-11-25.json", import.meta.url), "utf8"),
) as { fetchedAt: number; events: unknown[] };
const NOW = BigInt(feed.fetchedAt);
const isUpDown = (eventId: string) =>
  JSON.stringify(feed.events.find((e) => (e as { eventId: string }).eventId === eventId)).includes("updown");

describe("the sandbox's Predictions list", () => {
  const sandbox = {
    now: NOW,
    deadline: NOW + 15n * 60n,
    gap: gapSecondsFor("devnet"),
    shortSeries: shortSeriesFor("devnet"),
  };

  it("offers at least one market on a 15-minute Loan, all closing before the Deadline minus the gap", () => {
    const choices = selectChoices(feed.events, sandbox);
    expect(choices.length).toBeGreaterThan(0);
    expect(choices.some((c) => isUpDown(c.eventId))).toBe(true);
    for (const c of choices) expect(c.closeTime <= sandbox.deadline - sandbox.gap).toBe(true);
  });

  it("is empty without the Up-or-Down series, which is how the Player found it", () => {
    const without = selectChoices(feed.events, { ...sandbox, shortSeries: false });
    expect(without.some((c) => isUpDown(c.eventId))).toBe(false);
  });
});

describe("mainnet's list is unchanged", () => {
  it("does not switch the short series on, and the real gap stays 24 hours", () => {
    expect(shortSeriesFor("mainnet")).toBe(false);
    expect(gapSecondsFor("mainnet")).toBe(MIN_GAP_SECONDS);
  });

  it("offers the same markets as before, none of them an Up-or-Down series", () => {
    const ask = { now: NOW, deadline: NOW + 64n * 3600n, gap: MIN_GAP_SECONDS };
    const before = selectChoices(feed.events, ask);
    const now = selectChoices(feed.events, { ...ask, shortSeries: shortSeriesFor("mainnet") });
    expect(now).toEqual(before);
    expect(now.some((c) => isUpDown(c.eventId))).toBe(false);
  });
});

describe("a sandbox bet on an Up-or-Down market, end to end", () => {
  it("is placed, then resolved by the real market's id once it has closed", async () => {
    const choice = selectChoices(feed.events, {
      now: NOW,
      deadline: NOW + 15n * 60n,
      gap: gapSecondsFor("devnet"),
      shortSeries: true,
    }).find((c) => isUpDown(c.eventId));
    expect(choice).toBeDefined();
    if (!choice) return;
    const option = choice.options[0];
    const saved: StoredBet[] = [];
    const asked: string[] = [];
    // open while the bet is placed; closed with its real result once it is read after the close
    let closed = false;
    const getMarket = (async (id: string) => {
      asked.push(id);
      return closed
        ? { open: false, closeTime: option.closeTime, yesPriceUsd: null, noPriceUsd: null, result: "yes" }
        : { open: true, closeTime: option.closeTime, yesPriceUsd: 510_000n, noPriceUsd: null, result: null };
    }) as never;
    const out = await runBet({
      wallet: {
        name: "t",
        address: "2dAL1c2HuXeMxZseLR1J7QiuP4ANCWMU3N9eMukL7zow" as never,
        signTransaction: async (t) => t,
      },
      card: "Card",
      loanNumber: 7n,
      pick: { choice, option, side: "yes", amount: 5_000_000n },
      title: choice.title,
      network: "devnet",
      onProgress: () => undefined,
      confirm: async () => true,
      deps: { now: () => NOW, getMarket, save: (b: StoredBet) => saved.push(b) } as never,
    });
    expect(out.ok).toBe(true);
    closed = true;
    const bet = saved[0];
    expect(bet.kind === "stand-in" && bet.bet.marketId).toBe(option.marketId);
    const read = await readBetState(bet, {
      now: () => option.closeTime + 30n,
      getMarket,
      save: (b: StoredBet) => saved.push(b),
    } as never);
    expect(asked).toContain(option.marketId);
    expect(read.state).toMatchObject({ kind: "won" });
  });
});
