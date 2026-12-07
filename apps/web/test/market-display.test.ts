import { describe, expect, it } from "vitest";
import { MARKET_CHIPS, marketDisplay, marketsFor } from "../src/lib/pm/display";

const DEVNET_MARKETS = [
  ["ya3qxn3RUdFEwYUEZWoKWkhiTFL6LYuZz8JE3pUU4Cz", "Will the first finalized slot after close be even?"],
  ["BEphj8tQwHiVfCw5cMvMfJmanZQWH5FrmR6MpC4v1BRY", "QA: will the published test result be YES?"],
  ["4x4LvrBgN4PWoXWqnmgtMZFSAb8SivsmnoN4S4godmFy", "Will the first finalized slot after close be even?"],
  ["DPaCWCsEcLSXzPqG35niadRdBQRgYj2sMnBkVatULNFo", "Packs bought on 2026-12-01 UTC: more than 10000?"],
  ["87n9bk7aXuwyWnQ6YAXweYw66vPDDS85epE4UmSFxgSL", "Kasor QA 46: ten-minute test market"],
  ["EsFLs1f3HpmYRUgxw5RHLeACFvjkMLxWEV8XrgiALxf5", "Packs bought on 2026-12-01 UTC: more than 300?"],
  ["63o6Jd6w2jLgHk97hx2Ly5F8WxpKVt1WfAEEXqv5W3Yp", "Pack sales on 2026-12-01 UTC above $12000?"],
  ["CTZfnAUMf9h3wzTFn3mwstTZ4oh7XK4DZqBoJLQyTRdS", "Packs bought on 2026-11-30 UTC: more than 293?"],
  ["7Da6WiEkqRuHNp4N2EVyYfzJXgs7BBxzr1BjMRTPqn3J", "QA 46 two Cards on YES?"],
  ["HX9MWR5xyBMUtqaseKMS1Jssq8z886YZVe4hYtdZshNs", "QA 46 retry after Borrow?"],
  ["2yhmj42z3oYQoy83xU2WYPAqaFUNVGe1HHZZaJmRYFY3", "Will Ana keep her Card today?"],
  ["3iEJaXtFu45K9MHqvRrs8yUbSRNhUYHevvY9AF94HtHq", "Will the first finalized slot after 00:00 UTC be even?"],
] as const;

const NOW = Date.UTC(2026, 11, 1, 15) / 1000;
const shown = (title: string, market = "unlisted", now = NOW) => marketDisplay({ market, title }, now);

describe("a market's short title and category", () => {
  it("reads a pack sales market as packs sold today, in dollars", () => {
    expect(shown("Pack sales on 2026-12-01 UTC above $12000?")).toEqual({
      short: "Packs sold today above $12,000?",
      category: "sales",
      art: "/markets/own-sales.webp",
    });
  });
  it("reads a packs bought market as a number of packs", () => {
    expect(shown("Packs bought on 2026-12-01 UTC: more than 10000?")).toEqual({
      short: "More than 10,000 packs today?",
      category: "packs",
      art: "/markets/own-packs.webp",
    });
  });
  it.each([
    ["2026-12-02", "Packs sold tomorrow above $15,000?"],
    ["2026-11-30", "Packs sold yesterday above $15,000?"],
    ["2026-12-05", "Packs sold on Dec 5 above $15,000?"],
  ])("names the market's UTC day %s by how far it is from today's", (day, short) => {
    expect(shown(`Pack sales on ${day} UTC above $15000?`).short).toBe(short);
  });
  it("counts the day in UTC, the day the rule reads", () => {
    const lateInUtc = Date.UTC(2026, 11, 1, 23, 59) / 1000;
    const earlyNextUtc = Date.UTC(2026, 11, 2, 0, 1) / 1000;
    const title = "Packs bought on 2026-12-01 UTC: more than 300?";
    expect(shown(title, "m", lateInUtc).short).toBe("More than 300 packs today?");
    expect(shown(title, "m", earlyNextUtc).short).toBe("More than 300 packs yesterday?");
  });
  it.each(DEVNET_MARKETS)("gives devnet market %s a short title of its own", (market, title) => {
    const { short } = shown(title, market);
    expect(short).not.toBe(title);
    expect(short.length).toBeLessThan(title.length);
    expect(short.length).toBeLessThanOrEqual(34);
    if (title.endsWith("?")) expect(short).toMatch(/\?$/);
  });
  it("shortens an unknown market's question at a word, keeping a question a question", () => {
    expect(shown("Will the price of SOL close above $250 on the last day of December 2026?")).toEqual({
      short: "Will the price of SOL close above $250…?",
      category: "other",
      art: "/brand/kasor-seal-brass.svg",
    });
    expect(shown("Will it be even?")).toEqual({
      short: "Will it be even?",
      category: "other",
      art: "/brand/kasor-seal-brass.svg",
    });
  });
});

describe("the list's filter chips", () => {
  const HOUR = 3600;
  const market = (market: string, title: string, start: number, end: number) => ({
    market,
    title,
    start,
    end,
  });
  const markets = [
    market("sales-closing", "Pack sales on 2026-12-01 UTC above $12000?", NOW - 15 * HOUR, NOW + 2 * HOUR),
    market("count-new", "Packs bought on 2026-12-02 UTC: more than 300?", NOW - HOUR, NOW + 33 * HOUR),
    market("other", "Will it be even?", NOW - 10 * HOUR, NOW + 10 * HOUR),
  ];
  const ids = (chip: Parameters<typeof marketsFor>[0]) => marketsFor(chip, markets, NOW).map((m) => m.market);

  it("offers All, Closing soon, Events, one chip per template category, and New", () => {
    expect(MARKET_CHIPS.map((c) => c.label)).toEqual([
      "All",
      "Closing soon",
      "Events",
      "Sales",
      "Packs",
      "New",
    ]);
  });
  it("keeps the list's order under every chip", () => {
    expect(ids("all")).toEqual(["sales-closing", "count-new", "other"]);
    expect(ids("sales")).toEqual(["sales-closing"]);
    expect(ids("packs")).toEqual(["count-new"]);
  });
  it("calls a market closing soon in its last 6 hours, and new in its first 6", () => {
    expect(ids("closing")).toEqual(["sales-closing"]);
    expect(ids("new")).toEqual(["count-new"]);
    expect(marketsFor("closing", markets, NOW + 4 * HOUR + 1).map((m) => m.market)).toEqual([
      "sales-closing",
      "other",
    ]);
  });
});
