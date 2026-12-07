// @vitest-environment happy-dom
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { act } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { HomeMarkets } from "../src/components/HomeMarkets";
import { HOME_MARKETS, PM_NOW, pmMarket } from "../src/lib/pm/fixtureMarkets";
import { HOME_MARKETS_PHONE, HOME_MARKETS_WIDE, homeMarkets } from "../src/lib/pm/homeMarkets";
import type { Market } from "../src/lib/pm/market";
import { createRoot, type Root } from "./helpers/dataRoot";

const ids = (chosen: Market[] | "loading" | "none") =>
  Array.isArray(chosen) ? chosen.map((m) => m.market) : chosen;
const market = (id: string, closesIn: number, winner = 0): Market => ({
  ...pmMarket(id, "Will it be even?", closesIn),
  winner,
});

describe("the first screen's choice of markets (ticket 123)", () => {
  it("shows open markets only: none that has ended, none with a result", () => {
    const markets = [
      market("ended", -1),
      market("at-its-end", 0),
      market("decided", 600, 1),
      market("open", 600),
    ];
    expect(ids(homeMarkets({ markets, failed: false }, PM_NOW))).toEqual(["open"]);
  });

  it("puts the market closing soonest first, and keeps the feed's order between markets closing together", () => {
    const markets = [market("late", 900), market("soon-a", 60), market("mid", 300), market("soon-b", 60)];
    expect(ids(homeMarkets({ markets, failed: false }, PM_NOW))).toEqual(["soon-a", "soon-b", "mid", "late"]);
  });

  it("holds as many as a wide screen shows, six, of which a phone shows four", () => {
    const markets = Array.from({ length: 9 }, (_, i) => market(`m${i}`, 60 * (9 - i)));
    expect(ids(homeMarkets({ markets, failed: false }, PM_NOW))).toEqual([
      "m8",
      "m7",
      "m6",
      "m5",
      "m4",
      "m3",
    ]);
    expect([HOME_MARKETS_PHONE, HOME_MARKETS_WIDE]).toEqual([4, 6]);
  });

  it("the fixture's eight markets come out as the six open ones closing soonest", () => {
    expect(ids(homeMarkets({ markets: HOME_MARKETS, failed: false }, PM_NOW))).toEqual([
      "fixture-sales",
      "fixture-300",
      "fixture-10000",
      "fixture-500",
      "fixture-tomorrow",
      "fixture-sales-tomorrow",
    ]);
  });

  it("is loading until the first read answers", () => {
    expect(homeMarkets({ markets: undefined, failed: false }, PM_NOW)).toBe("loading");
  });

  it("leaves the section out when no market is open", () => {
    expect(homeMarkets({ markets: [], failed: false }, PM_NOW)).toBe("none");
    expect(homeMarkets({ markets: [market("ended", -60)], failed: false }, PM_NOW)).toBe("none");
  });

  it("leaves the section out when the read fails, and keeps the markets it has when a later read fails", () => {
    expect(homeMarkets({ markets: undefined, failed: true }, PM_NOW)).toBe("none");
    expect(ids(homeMarkets({ markets: [market("open", 600)], failed: true }, PM_NOW))).toEqual(["open"]);
  });
});

describe("the first screen's Predictions section", () => {
  let node: HTMLDivElement;
  let root: Root;
  beforeEach(() => {
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    vi.useFakeTimers({ now: PM_NOW * 1000 });
    node = document.createElement("div");
    root = createRoot(node);
  });
  afterEach(() => {
    act(() => root.unmount());
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });
  const answer = (response: Response | Promise<Response>) => {
    const fetched = vi.fn(async (_url: string) => response);
    vi.stubGlobal("fetch", fetched);
    return fetched;
  };
  const show = () => act(async () => root.render(<HomeMarkets />));
  const hrefs = (selector: string) => [...node.querySelectorAll(selector)].map((a) => a.getAttribute("href"));

  it("reads the Predictions list's markets and shows them as its cards, each opening its market's screen", async () => {
    const fetched = answer(Response.json({ markets: HOME_MARKETS }));
    await show();
    expect(fetched.mock.calls.map(([url]) => url)).toEqual(["/api/pm/markets"]);
    expect(node.querySelector("h2")?.textContent).toBe("Predictions");
    expect(hrefs(".home-markets-list > .mk > .mk-open")).toEqual([
      "/predictions/fixture-sales",
      "/predictions/fixture-300",
      "/predictions/fixture-10000",
      "/predictions/fixture-500",
      "/predictions/fixture-tomorrow",
      "/predictions/fixture-sales-tomorrow",
    ]);
    expect(node.querySelector(".mk.lead")).toBeNull();
    expect(node.querySelector(".mk")?.textContent).toContain("50%");
    expect(node.querySelector("[aria-busy='true']")).toBeNull();
  });

  it("offers See all, which opens Predictions", async () => {
    answer(Response.json({ markets: HOME_MARKETS }));
    await show();
    const all = [...node.querySelectorAll("a")].find((a) => a.textContent?.startsWith("See all"));
    expect(all?.getAttribute("href")).toBe("/predictions");
  });

  it("holds the cards' places while the markets load", async () => {
    answer(new Promise<Response>(() => {}));
    await show();
    expect(node.querySelector("section")?.getAttribute("aria-busy")).toBe("true");
    expect(node.querySelector("[role='status']")?.textContent).toBe("Loading markets");
    expect(node.querySelectorAll(".home-markets-list > .mk")).toHaveLength(HOME_MARKETS_WIDE);
    expect(node.querySelector(".home-markets-list a")).toBeNull();
  });

  it("shows the empty state, without a way to the packs, when no market is open", async () => {
    answer(Response.json({ markets: [] }));
    await show();
    expect(node.querySelector("h2")?.textContent).toBe("Predictions");
    expect(node.querySelector(".mk-empty-art")?.getAttribute("src")).toBe("/predictions/empty.webp");
    expect(node.querySelector('[role="status"]')?.textContent).toBe("No markets are open right now.");
    expect([...node.querySelectorAll("a")].some((a) => a.textContent === "Rip a pack")).toBe(false);
  });

  it("is left out when the markets cannot be read", async () => {
    answer(Response.json({ error: "unavailable" }, { status: 503 }));
    await show();
    expect(node.innerHTML).toBe("");
  });

  it("a phone puts the fifth and sixth cards away, and a wide screen shows all six three to a row", () => {
    const css = readFileSync(join(process.cwd(), "src/app/globals.css"), "utf8").replace(/\s+/g, " ");
    expect(css).toContain(
      `@media (max-width: 1023px) { .home-markets-list > :nth-child(n + ${HOME_MARKETS_PHONE + 1}) { display: none; } }`,
    );
    expect(css).toContain(
      "@media (min-width: 1024px) { .home-markets-list { grid-template-columns: repeat(3, minmax(0, 1fr)); } }",
    );
  });
});
