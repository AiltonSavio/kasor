import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { inBand, PRICE_BAND } from "../src/lib/predict/band";
import { MAX_CHOICES, selectChoices } from "../src/lib/predict/markets";
import { MIN_GAP_SECONDS } from "../src/lib/predict/rule";
import { ROUNDS_ENABLED } from "../src/lib/predict/switches";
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
/** A game or an event with two options, the least an event may have to be listed. */
const two = (m: Market, other: Partial<Market> = {}): Market[] => [
  m,
  { ...m, marketId: `${m.marketId}-b`, ...other },
];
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
      event(`g${i}`, "sports", two(market(`m${i}`, 30 - i * 2))),
    );
    const choices = selectChoices(events, { now: NOW, deadline: DEADLINE });
    expect(ids(choices)).toEqual(["g9", "g8", "g7", "g6", "g5", "g4"]);
  });

  it("leaves out politics, other categories, other providers, closed and cancelled markets", () => {
    const events = [
      event("politics", "politics", two(market("p", 5, { sportsMarketType: null }))),
      event("kalshi", "crypto", two(market("k", 5, { provider: "kalshi", sportsMarketType: null }))),
      event("closed", "sports", two(market("c", 5, { status: "closed" }))),
      event("cancelled", "sports", two(market("x", 5, { status: "cancelled" }))),
      event("esports", "esports", two(market("e", 5))),
      event("ok", "sports", two(market("o", 5))),
    ];
    expect(ids(selectChoices(events, { now: NOW, deadline: DEADLINE }))).toEqual(["ok"]);
  });

  it("offers crypto price markets with every strike that has a price, and drops a market with none", () => {
    const events = [
      event(
        "btc",
        "crypto",
        [
          market("a", 10, {
            sportsMarketType: null,
            pricing: { buyYesPriceUsd: 900000, buyNoPriceUsd: 110000 },
          }),
          market("c", 10, {
            sportsMarketType: null,
            pricing: { buyYesPriceUsd: 400000, buyNoPriceUsd: 610000 },
          }),
          market("b", 10, { sportsMarketType: null, pricing: { buyYesPriceUsd: 0, buyNoPriceUsd: 0 } }),
        ],
        "Bitcoin above ___ on Friday?",
      ),
    ];
    const [choice] = selectChoices(events, { now: NOW, deadline: DEADLINE });
    expect(choice.kind).toBe("crypto");
    expect(choice.options.map((o) => o.marketId)).toEqual(["a", "c"]);
    expect(choice.options[0].yesPriceUsd).toBe(900000n);
    expect(choice.options[0].noPriceUsd).toBe(110000n);
  });

  it("reads a missing side's price of zero as not offered", () => {
    const [choice] = selectChoices([event("g", "sports", two(market("m", 5)))], {
      now: NOW,
      deadline: DEADLINE,
    });
    expect(choice.options[0].yesPriceUsd).toBe(500000n);
    expect(choice.options[0].noPriceUsd).toBeNull();
  });

  it("a Loan with under 24 hours left is offered no sports or crypto market", () => {
    const events = [
      event("g", "sports", two(market("m", 1))),
      event("b", "crypto", two(market("c", 2, { sportsMarketType: null }))),
    ];
    expect(selectChoices(events, { now: NOW, deadline: NOW + 23n * 3600n })).toEqual([]);
  });
});

describe("the price band: nothing priced at 97 cents or above, or 3 cents or below, is offered", () => {
  const strikes = (...prices: number[]) =>
    event(
      "btc",
      "crypto",
      prices.map((p, i) =>
        market(`s${i}`, 10, { sportsMarketType: null, pricing: { buyYesPriceUsd: p, buyNoPriceUsd: 0 } }),
      ),
      "Bitcoin above ___ on Friday?",
    );
  const offered = (e: ReturnType<typeof strikes>) =>
    selectChoices([e], { now: NOW, deadline: DEADLINE })[0]?.options.map((o) => o.marketId) ?? [];

  it("has its two bounds in one place: 3 cents and 97 cents", () => {
    expect(PRICE_BAND).toEqual({ min: 30_000n, max: 970_000n });
  });

  it("keeps a price strictly between the bounds and drops the bounds themselves and beyond", () => {
    expect(inBand(30_001n)).toBe(true);
    expect(inBand(969_999n)).toBe(true);
    expect(inBand(30_000n)).toBe(false);
    expect(inBand(970_000n)).toBe(false);
    expect(inBand(0n)).toBe(false);
    expect(inBand(1_000_000n)).toBe(false);
  });

  it("drops options out of the band and lists the event while two remain", () => {
    expect(offered(strikes(990_000, 600_000, 500_000, 20_000))).toEqual(["s1", "s2"]);
    expect(offered(strikes(969_999, 970_000, 30_000, 30_001))).toEqual(["s0", "s3"]);
  });

  it("does not list an event with fewer than two options left", () => {
    expect(offered(strikes(990_000, 600_000, 1_000_000))).toEqual([]);
    expect(offered(strikes(600_000))).toEqual([]);
  });

  it("drops a side priced out of the band but keeps the other side of the same market", () => {
    const e = event(
      "btc",
      "crypto",
      [
        market("a", 10, {
          sportsMarketType: null,
          pricing: { buyYesPriceUsd: 980_000, buyNoPriceUsd: 400_000 },
        }),
        market("b", 10, {
          sportsMarketType: null,
          pricing: { buyYesPriceUsd: 500_000, buyNoPriceUsd: 500_000 },
        }),
      ],
      "Bitcoin above ___ on Friday?",
    );
    const [choice] = selectChoices([e], { now: NOW, deadline: DEADLINE });
    expect(choice.options[0].yesPriceUsd).toBeNull();
    expect(choice.options[0].noPriceUsd).toBe(400_000n);
    expect(choice.options[1].yesPriceUsd).toBe(500_000n);
  });

  it("a game where one team is already at 97 cents or more is not listed", () => {
    const g = event("g", "sports", [
      market("t1", 5, { pricing: { buyYesPriceUsd: 975_000 } }),
      market("t2", 5, { pricing: { buyYesPriceUsd: 40_000 } }),
    ]);
    expect(selectChoices([g], { now: NOW, deadline: DEADLINE })).toEqual([]);
  });
});

describe("the BTC rounds (switched on for these tests)", () => {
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
    const choices = selectChoices(live(at), { now: at, deadline: at + 3n * 3600n, rounds: true });
    expect(choices).toHaveLength(1);
    expect(choices[0].kind).toBe("round");
    expect(choices[0].options.map((o) => o.marketId).sort()).toEqual(
      first.markets.map((m) => m.marketId).sort(),
    );
    expect(choices[0].options.map((o) => o.label).sort()).toEqual(["Down", "Up"]);
  });

  it("are not offered before they open or after they close", () => {
    const before = open - 60n;
    expect(
      selectChoices(live(before), { now: before, deadline: before + 64n * 3600n, rounds: true }),
    ).toEqual([]);
    const closeAt = BigInt(first.markets[0].closeTime);
    // rounds run back to back, so another may open the second this one closes; this one is not offered
    expect(
      ids(selectChoices(live(closeAt), { now: closeAt, deadline: closeAt + 64n * 3600n, rounds: true })),
    ).not.toContain(first.eventId);
  });

  it("are not offered when the API says the round is not tradable, even inside its window", () => {
    const at = open + 60n;
    const events = live(at).map((e) => ({
      ...e,
      markets: e.markets.map((m) => ({ ...m, tradable: false })),
    }));
    expect(selectChoices(events, { now: at, deadline: at + 64n * 3600n, rounds: true })).toEqual([]);
  });

  it("come first when they close soonest, and share the six places with the other markets", () => {
    const at = open + 60n;
    const mixed = [...live(at), event("g", "sports", two(market("m", 10)))];
    const choices = selectChoices(mixed, { now: at, deadline: at + 64n * 3600n, rounds: true });
    expect(choices[0].kind).toBe("round");
    expect(choices.length).toBeLessThanOrEqual(MAX_CHOICES);
  });

  it("settle in the wallet at once: no keeper fill to wait for, USDC from 5 to 250", () => {
    const at = open + 60n;
    const [round] = selectChoices(live(at), { now: at, deadline: at + 3n * 3600n, rounds: true });
    expect(round.fill).toBe("instant");
    expect(round.minOrder).toBe(5_000_000n);
    expect(round.maxOrder).toBe(250_000_000n);
  });

  it("the other markets are filled later by a keeper and have a $5 minimum with no cap", () => {
    const [choice] = selectChoices([event("g", "sports", two(market("m", 5)))], {
      now: NOW,
      deadline: DEADLINE,
    });
    expect(choice.fill).toBe("keeper");
    expect(choice.minOrder).toBe(5_000_000n);
    expect(choice.maxOrder).toBeNull();
  });

  it("are left out unless the switch is on, which it is not in this version", () => {
    const at = open + 60n;
    expect(ROUNDS_ENABLED).toBe(false);
    expect(selectChoices(live(at), { now: at, deadline: at + 3n * 3600n })).toEqual([]);
  });
});

describe("short series are rounds by another name", () => {
  // A real listing read from the API at 13:05 ET on 24 Nov 2026: Polymarket's "Bitcoin Up or Down" over five minutes, tagged `5m`.
  const listed = JSON.parse(
    readFileSync(new URL("./fixtures/predict-updown-event.json", import.meta.url), "utf8"),
  );
  const open = BigInt(listed[0].markets[0].openTime);
  const asked = { now: open + 100n, deadline: open + 64n * 3600n, gap: 120n };

  it("the real listing is open, priced and in the time window, and is still not offered", () => {
    const m = listed[0].markets[0];
    expect(m.status).toBe("open");
    expect(BigInt(m.closeTime)).toBeGreaterThan(asked.now);
    expect(selectChoices(listed, asked)).toEqual([]);
    expect(selectChoices(listed, { ...asked, rounds: true })).toEqual([]);
  });
  it("is told by its duration tag, not by its title", () => {
    const retitled = [
      {
        ...listed[0],
        metadata: { ...listed[0].metadata, title: "Will Bitcoin be higher?", slug: "btc-higher" },
      },
    ];
    expect(selectChoices(retitled, asked)).toEqual([]);
  });
  it("is told by its slug when it carries no tag", () => {
    const untagged = [{ ...listed[0], tags: ["crypto"] }];
    expect(selectChoices(untagged, asked)).toEqual([]);
  });
  it("a plain price market with the same two options is still offered", () => {
    const plain = [
      { ...listed[0], tags: ["crypto"], metadata: { ...listed[0].metadata, slug: "bitcoin-above-100k" } },
    ];
    expect(selectChoices(plain, asked)).toHaveLength(1);
  });
});
