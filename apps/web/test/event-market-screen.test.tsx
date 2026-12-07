// @vitest-environment happy-dom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { MarketView } from "../src/components/MarketScreen";
import { MARKET_CHIPS, marketDisplay, marketsFor } from "../src/lib/pm/display";
import { marketRule } from "../src/lib/pm/events";
import type { Market } from "../src/lib/pm/market";

const { RULE, URL } = vi.hoisted(() => ({
  RULE: "Yes if Bandai's official One Piece Card Game banned and restricted list shows a change dated before 2026-12-31 00:00 UTC. Otherwise No.",
  URL: "https://en.onepiece-cardgame.com/rules/restriction/",
}));
vi.mock("../src/lib/pm/events.json", () => ({
  default: {
    banlist: {
      short: "One Piece banlist changes by Dec 31?",
      rule: RULE,
      source: "Bandai's official One Piece Card Game banned and restricted list",
      url: URL,
    },
  },
}));

const NOW = Date.UTC(2026, 11, 8, 12) / 1000;
const base = {
  market: "banlist",
  title: "Will the One Piece banned or restricted list change by Dec 31?",
  start: NOW - 3600,
  end: Date.UTC(2026, 11, 31) / 1000,
  last: NOW - 3600,
  yes: 10_000_000,
  no: 10_000_000,
  liquidity: 120_000,
  winner: 0,
  creator: "creator",
  mint: "currency",
};
const event: Market = { ...base, rule: marketRule(base, "devnet") };

let node: HTMLDivElement;
let root: Root;
beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  node = document.createElement("div");
  root = createRoot(node);
});
afterEach(() => {
  act(() => root.unmount());
  vi.unstubAllGlobals();
});

describe("an event market (dated official event, resolved by hand)", () => {
  it("shows the event's rule, and Check it opens the official page", async () => {
    await act(async () =>
      root.render(
        <MarketView state={{ kind: "open", market: event }} now={NOW} others={[]} onSide={vi.fn()} />,
      ),
    );
    expect(node.querySelector(".ms-topline span")?.textContent).toBe("Events");
    expect(node.querySelector("h1")?.textContent).toBe("One Piece banlist changes by Dec 31?");
    expect(node.querySelector(".ms-rule-text")?.textContent).toBe(RULE);
    const check = [...node.querySelectorAll<HTMLAnchorElement>("details a")].find(
      (a) => a.textContent === "Check it",
    );
    expect(check?.href).toBe(URL);
    expect(node.querySelector("details")?.textContent).toContain("Bandai's official One Piece Card Game");
  });
  it("is listed under the Events chip with the events picture, and a template market is not", () => {
    expect(MARKET_CHIPS.map((c) => c.label)).toContain("Events");
    const sales = { ...base, market: "sales", title: "Pack sales on 2026-12-08 UTC above $12000?" };
    expect(marketsFor("events", [event, sales], NOW).map((m) => m.market)).toEqual(["banlist"]);
    expect(marketDisplay(event, NOW)).toEqual({
      short: "One Piece banlist changes by Dec 31?",
      category: "events",
      art: "/markets/own-events.webp",
    });
  });
});
