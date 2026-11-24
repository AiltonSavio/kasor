import { describe, expect, it } from "vitest";
import { MAX_CHOICES, selectChoices } from "../src/lib/predict/markets";
import { MIN_GAP_SECONDS } from "../src/lib/predict/rule";
import { type FixtureMarket as Market, real, rounds } from "./helpers/predict-fixtures";

const HOUR = 3600;
// The Polymarket lists in the fixture were read at this moment (Unix seconds); the Deadline is 64 hours later, as for a Card pulled just now.
const NOW = BigInt(Math.floor(real.now));
const DEADLINE = NOW + 64n * 3600n;

function event(id: string, category: string, markets: Market[], title = id) {
  return { eventId: id, category, metadata: { title }, markets };
}
function market(id: string, closeInHours: number, extra: Partial<Market> = {}): Market {
  return {
    provider: "polymarket",
    marketId: id,
    status: "open",
    title: id,
    openTime: Number(NOW) - 100,
    closeTime: Number(NOW) + Math.round(closeInHours * HOUR),
    sportsMarketType: "moneyline",
    pricing: { buyYesPriceUsd: 500000, buyNoPriceUsd: 0 },
    ...extra,
  };
}
const ids = (cs: { eventId: string }[]) => cs.map((c) => c.eventId);

describe("the markets offered on a Loan", () => {
  it("from real listings: at most six, soonest close first, only sports games and crypto price markets", () => {
    const choices = selectChoices(real.events, { now: NOW, deadline: DEADLINE });
    expect(choices.length).toBeGreaterThan(0);
    expect(choices.length).toBeLessThanOrEqual(MAX_CHOICES);
    const closes = choices.map((c) => c.closeTime);
    expect([...closes].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0))).toEqual(closes);
    for (const c of choices) {
      expect(["sports", "crypto"]).toContain(c.kind);
      expect(c.options.length).toBeGreaterThan(0);
      for (const o of c.options) {
        expect(o.closeTime).toBeGreaterThan(NOW);
        expect(o.closeTime).toBeLessThanOrEqual(DEADLINE - MIN_GAP_SECONDS);
      }
    }
  });

  it("from real listings: sports games offer only the winner market, never spreads, totals or exact scores", () => {
    const sports = selectChoices(real.events, { now: NOW, deadline: DEADLINE }).filter(
      (c) => c.kind === "sports",
    );
    expect(sports.length).toBeGreaterThan(0);
    const wanted = new Map<string, string>();
    for (const e of real.events) for (const m of e.markets) wanted.set(m.marketId, m.sportsMarketType ?? "");
    for (const c of sports) for (const o of c.options) expect(wanted.get(o.marketId)).toBe("moneyline");
  });

  it("from real listings: leaves out the tennis matches whose close is a placeholder days after the game, and an open market whose close has passed", () => {
    const choices = selectChoices(real.events, { now: NOW, deadline: DEADLINE });
    const shown = new Set(choices.flatMap((c) => c.options.map((o) => o.marketId)));
    const tooLate = real.events
      .flatMap((e) => e.markets)
      .filter((m) => m.closeTime > Number(DEADLINE - MIN_GAP_SECONDS));
    const alreadyClosed = real.events
      .flatMap((e) => e.markets)
      .filter((m) => m.status === "open" && m.closeTime <= Number(NOW));
    expect(tooLate.length).toBeGreaterThan(0);
    expect(alreadyClosed.length).toBeGreaterThan(0);
    for (const m of [...tooLate, ...alreadyClosed]) expect(shown.has(m.marketId)).toBe(false);
  });

  it("keeps the six soonest of many, soonest first", () => {
    const events = Array.from({ length: 10 }, (_, i) =>
      event(`g${i}`, "sports", [market(`m${i}`, 30 - i * 2)]),
    );
    const choices = selectChoices(events, { now: NOW, deadline: DEADLINE });
    expect(ids(choices)).toEqual(["g9", "g8", "g7", "g6", "g5", "g4"]);
  });

  it("leaves out politics, other categories, other providers, closed and cancelled markets", () => {
    const events = [
      event("politics", "politics", [market("p", 5, { sportsMarketType: null })]),
      event("kalshi", "crypto", [market("k", 5, { provider: "kalshi", sportsMarketType: null })]),
      event("closed", "sports", [market("c", 5, { status: "closed" })]),
      event("cancelled", "sports", [market("x", 5, { status: "cancelled" })]),
      event("esports", "esports", [market("e", 5)]),
      event("ok", "sports", [market("o", 5)]),
    ];
    expect(ids(selectChoices(events, { now: NOW, deadline: DEADLINE }))).toEqual(["ok"]);
  });

  it("offers crypto price markets with every open strike, and drops a market that has no price on either side", () => {
    const events = [
      event("btc", "crypto", [
        market("a", 10, {
          sportsMarketType: null,
          pricing: { buyYesPriceUsd: 900000, buyNoPriceUsd: 110000 },
        }),
        market("b", 10, { sportsMarketType: null, pricing: { buyYesPriceUsd: 0, buyNoPriceUsd: 0 } }),
      ]),
    ];
    const [choice] = selectChoices(events, { now: NOW, deadline: DEADLINE });
    expect(choice.kind).toBe("crypto");
    expect(choice.options.map((o) => o.marketId)).toEqual(["a"]);
    expect(choice.options[0].yesPriceUsd).toBe(900000n);
    expect(choice.options[0].noPriceUsd).toBe(110000n);
  });

  it("reads a missing side's price of zero as not offered", () => {
    const [choice] = selectChoices([event("g", "sports", [market("m", 5)])], {
      now: NOW,
      deadline: DEADLINE,
    });
    expect(choice.options[0].yesPriceUsd).toBe(500000n);
    expect(choice.options[0].noPriceUsd).toBeNull();
  });

  it("a Loan with under 24 hours left is offered no sports or crypto market", () => {
    const events = [
      event("g", "sports", [market("m", 1)]),
      event("b", "crypto", [market("c", 2, { sportsMarketType: null })]),
    ];
    expect(selectChoices(events, { now: NOW, deadline: NOW + 23n * 3600n })).toEqual([]);
  });
});

describe("the BTC rounds", () => {
  const first = rounds.events[0];
  const open = BigInt(first.markets[0].openTime);
  const live = (at: bigint) =>
    rounds.events.map((e) => ({
      ...e,
      markets: e.markets.map((m) => ({
        ...m,
        tradable: BigInt(m.openTime) <= at && at < BigInt(m.closeTime),
      })),
    }));

  it("are offered while open, one choice per round with an Up and a Down side, whatever the Deadline", () => {
    const at = open + 60n;
    const choices = selectChoices(live(at), { now: at, deadline: at + 3n * 3600n });
    expect(choices).toHaveLength(1);
    expect(choices[0].kind).toBe("round");
    expect(choices[0].options.map((o) => o.marketId).sort()).toEqual(
      first.markets.map((m) => m.marketId).sort(),
    );
    expect(choices[0].options.map((o) => o.label).sort()).toEqual(["Down", "Up"]);
  });

  it("are not offered before they open or after they close", () => {
    const before = open - 60n;
    expect(selectChoices(live(before), { now: before, deadline: before + 64n * 3600n })).toEqual([]);
    const closeAt = BigInt(first.markets[0].closeTime);
    // rounds run back to back, so another may open the second this one closes; this one is not offered
    expect(
      ids(selectChoices(live(closeAt), { now: closeAt, deadline: closeAt + 64n * 3600n })),
    ).not.toContain(first.eventId);
  });

  it("are not offered when the API says the round is not tradable, even inside its window", () => {
    const at = open + 60n;
    const events = live(at).map((e) => ({
      ...e,
      markets: e.markets.map((m) => ({ ...m, tradable: false })),
    }));
    expect(selectChoices(events, { now: at, deadline: at + 64n * 3600n })).toEqual([]);
  });

  it("come first when they close soonest, and share the six places with the other markets", () => {
    const at = open + 60n;
    const mixed = [...live(at), event("g", "sports", [market("m", 10)])];
    const choices = selectChoices(mixed, { now: at, deadline: at + 64n * 3600n });
    expect(choices[0].kind).toBe("round");
    expect(choices.length).toBeLessThanOrEqual(MAX_CHOICES);
  });

  it("settle in the wallet at once: no keeper fill to wait for, USDC from 5 to 250", () => {
    const at = open + 60n;
    const [round] = selectChoices(live(at), { now: at, deadline: at + 3n * 3600n });
    expect(round.fill).toBe("instant");
    expect(round.minOrder).toBe(5_000_000n);
    expect(round.maxOrder).toBe(250_000_000n);
  });

  it("the other markets are filled later by a keeper and have a $5 minimum with no cap", () => {
    const [choice] = selectChoices([event("g", "sports", [market("m", 5)])], {
      now: NOW,
      deadline: DEADLINE,
    });
    expect(choice.fill).toBe("keeper");
    expect(choice.minOrder).toBe(5_000_000n);
    expect(choice.maxOrder).toBeNull();
  });
});
