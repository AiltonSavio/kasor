// @vitest-environment happy-dom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { MarketView } from "../src/components/MarketScreen";
import type { Market } from "../src/lib/pm/market";
import { buildTitle, ruleFor } from "../src/lib/pm/rules";
import { withData } from "./helpers/dataRoot";

const NOW = Date.UTC(2026, 11, 1, 15) / 1000;
const title = buildTitle({ kind: "volume", day: "2026-12-01", threshold: 12000 });
const sales: Market = {
  title,
  market: "sales",
  start: NOW - 15 * 3600,
  end: NOW + 9 * 3600,
  last: NOW - 3600,
  yes: 10_000_000,
  no: 10_000_000,
  liquidity: 120_000,
  winner: 0,
  creator: "creator",
  mint: "currency",
  rule: ruleFor(title, "devnet"),
};
const count: Market = {
  ...sales,
  market: "count",
  title: buildTitle({ kind: "count", day: "2026-12-01", threshold: 300 }),
  rule: undefined,
};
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
type Props = Parameters<typeof MarketView>[0];
const show = (props: Partial<Props>) =>
  act(async () =>
    root.render(
      withData(
        <MarketView
          state={{ kind: "open", market: sales }}
          now={NOW}
          others={[]}
          onSide={vi.fn()}
          {...props}
        />,
      ),
    ),
  );
const text = (selector: string) => node.querySelector(selector)?.textContent;
const sides = () => [...node.querySelectorAll<HTMLButtonElement>(".ms-bar button")];

describe("a market's own screen (ticket 99, laid out as world.xyz's event page)", () => {
  it("leads with its category and closing time, then its picture, short title and the Yes chance", async () => {
    await show({});
    expect([...node.querySelectorAll(".ms-topline span")].map((s) => s.textContent)).toEqual([
      "Sales",
      "Closes in 9h 0m",
    ]);
    expect(node.querySelector(".ms-head .mk-pic")).not.toBeNull();
    expect(text("h1")).toBe("Packs sold today above $12,000?");
    expect(text(".ms-chance-figure")).toBe("50%");
    expect(text(".ms-chance-word")).toBe("chance");
  });
  it("says its rule in a sentence, with the question it resolves on and how to check it behind Show more", async () => {
    await show({});
    expect(text(".ms-rule-text")).toBe(sales.rule?.text);
    const more = node.querySelector("details");
    expect(more?.querySelector("summary")?.textContent).toBe("Show more");
    expect(more?.textContent).toContain(title);
    expect(more?.querySelector<HTMLAnchorElement>("a")?.textContent).toBe("Check it");
  });
  it("keeps Yes and No at the bottom with their prices, each opening its bet", async () => {
    const onSide = vi.fn();
    await show({ onSide });
    expect(sides().map((b) => b.textContent)).toEqual(["Yes 50¢", "No 50¢"]);
    await act(async () => sides()[1]?.click());
    expect(onSide).toHaveBeenCalledWith("no");
  });
  it("says a closed market has closed and names the side that won, with no bet offered", async () => {
    await show({ state: { kind: "closed", market: { ...sales, end: NOW - 60, winner: 2 } } });
    expect(text(".ms-topline span:last-child")).toBe("Closed");
    expect(text(".ms-result")).toBe("No won");
    expect(node.querySelector(".ms-result")?.classList.contains("no")).toBe(true);
    expect(sides()).toEqual([]);
  });
  it("closes by its own clock the moment it ends, before the server says so, offering no bet", async () => {
    await show({ now: sales.end + 1 });
    expect(text(".ms-topline span:last-child")).toBe("Closed");
    expect(text(".ms-result")).toBe("Awaiting result");
    expect(sides()).toEqual([]);
  });
  it("says the result is on its way while a closed market waits for it", async () => {
    await show({ state: { kind: "closed", market: { ...sales, end: NOW - 60 } } });
    expect(text(".ms-result")).toBe("Awaiting result");
    expect(node.querySelector(".ms-chance")).toBeNull();
  });
  it("suggests the other open markets at the end, each opening its own screen", async () => {
    await show({ others: [sales, count] });
    const more = [...node.querySelectorAll<HTMLAnchorElement>(".ms-more .mk-open")].map((a) =>
      a.getAttribute("href"),
    );
    expect(more).toEqual(["/predictions/count"]);
  });
  it("shows the bet just placed, with a link to it", async () => {
    await show({ placed: "5".repeat(87) });
    expect(text(".ms-placed")).toContain("Bet placed");
    expect(node.querySelector<HTMLAnchorElement>(".ms-placed a")?.href).toContain("5".repeat(87));
  });
  it("says so for an address with no market, with the way back to the markets", async () => {
    await show({ state: { kind: "missing" } });
    expect(text('[role="status"]')).toBe("There is no market at this address.");
    expect(node.querySelector<HTMLAnchorElement>('.ms-missing a[href="/predictions"]')?.textContent).toBe(
      "See the markets",
    );
  });
  it("has a way back to the markets", async () => {
    await show({});
    expect(node.querySelector<HTMLAnchorElement>("a.back-arrow")?.getAttribute("href")).toBe("/predictions");
  });
  it("puts the trade panel beside the market on a wide screen", async () => {
    await show({ panel: <div className="stub-panel">trade</div> });
    expect(node.querySelector(".ms-panel .stub-panel")).not.toBeNull();
  });
});

describe("a market's statistics, activity and price line (ticket 100)", () => {
  const trade = (at: number, side: "yes" | "no", usdc: number, trader: string) => ({
    signature: `${trader}${at}`,
    at,
    trader,
    side,
    kind: "buy" as const,
    usdc,
    shares: usdc * 2,
    yes: 0.5,
  });
  const history = {
    volume: 67_650_000,
    traders: 3,
    trades24h: 9,
    activity: [
      trade(NOW - 120, "yes", 5_000_000, "7xKpQ2b7M1aT8yW3cVnR5dS9fG4hJ6kL0pZx3mQa"),
      trade(NOW - 540, "no", 12_000_000, "RghiL4nB8vC2xZ5mQ1wE7rT3yU9iO6pAs0dFAidu"),
    ],
    line: [
      { at: NOW - 3600, yes: 0.5 },
      { at: NOW, yes: 0.5 },
    ],
  };
  it("draws the chance over time with the volume, traders and trades of the last day under it", async () => {
    await show({ history });
    expect(node.querySelector(".chance-chart")).not.toBeNull();
    expect(text(".ms-stats")).toBe("$67.65 Vol · 3 traders · 9 trades today");
  });
  it("a closed market counts the trades of its last day and says so, never today (the hosted run of 2026-12-04)", async () => {
    const closed = { ...sales, end: NOW - 5 * 86_400 };
    await show({ state: { kind: "closed", market: closed }, history });
    expect(text(".ms-stats")).toBe("$67.65 Vol · 3 traders · 9 trades on its last day");
    await show({ now: sales.end + 1, history });
    expect(text(".ms-stats")).toBe("$67.65 Vol · 3 traders · 9 trades on its last day");
  });
  it("lists recent activity: who, bought or sold, which side, how much and when", async () => {
    await show({ history });
    expect([...node.querySelectorAll(".ms-activity li")].map((li) => li.textContent)).toEqual([
      "7xKp…3mQa bought Yes · $5 · 2m",
      "Rghi…Aidu bought No · $12 · 9m",
    ]);
  });
  it("leaves the chart, the statistics and the activity out when the history cannot be read, and keeps the rest", async () => {
    const onSide = vi.fn();
    await show({ history: undefined, onSide });
    expect(node.querySelector(".chance-chart, .ms-stats, .ms-activity")).toBeNull();
    expect(text("h1")).toBe("Packs sold today above $12,000?");
    await act(async () => sides()[0]?.click());
    expect(onSide).toHaveBeenCalledWith("yes");
  });
});
