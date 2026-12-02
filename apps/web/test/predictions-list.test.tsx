// @vitest-environment happy-dom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { MarketFeed } from "../src/components/PredictionsBoard";
import type { Market } from "../src/lib/pm/market";
import { buildTitle } from "../src/lib/pm/rules";

/** 2026-12-01 15:00 UTC. */
const NOW = Date.UTC(2026, 11, 1, 15) / 1000;
const market: Market = {
  title: "Will it be even?",
  market: "even",
  start: NOW - 3600,
  end: NOW + 43_200,
  last: NOW - 3600,
  yes: 10_000_000,
  no: 10_000_000,
  liquidity: 120_000,
  winner: 0,
  creator: "creator",
  mint: "currency",
};
let node: HTMLDivElement;
let root: Root;
beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal("matchMedia", () => ({
    matches: false,
    addEventListener: () => {},
    removeEventListener: () => {},
  }));
  node = document.createElement("div");
  root = createRoot(node);
});
afterEach(() => {
  act(() => root.unmount());
  vi.unstubAllGlobals();
});
const button = (words: string) =>
  [...node.querySelectorAll("button, a")].find((b) => b.textContent?.includes(words)) as
    | HTMLElement
    | undefined;
const click = (words: string) =>
  act(async () => {
    button(words)?.click();
  });

describe("the list of markets (ticket 98)", () => {
  const sales = {
    ...market,
    market: "sales",
    title: buildTitle({ kind: "volume", day: "2026-12-01", threshold: 12000 }),
    start: NOW - 15 * 3600,
    end: NOW + 9 * 3600,
    rule: {
      text: "Yes if more than $12,000 in USDC is paid for packs.",
      source: "the treasury",
      verifyUrl: "https://x",
    },
  };
  const count = {
    ...market,
    market: "count",
    title: buildTitle({ kind: "count", day: "2026-12-01", threshold: 300 }),
    start: NOW - 15 * 3600,
    end: NOW + 3 * 3600,
    yes: 4_000_000,
  };
  const list = (markets: Market[], now = NOW) =>
    act(async () => root.render(<MarketFeed fixture={{ markets, now }} />));
  const cards = () =>
    [...node.querySelectorAll(".mk")].map((c) => ({
      title: c.querySelector(".mk-title")?.textContent,
      chance: c.querySelector(".mk-chance")?.textContent,
      sides: [...c.querySelectorAll(".mk-sides a")].map((b) => b.textContent),
    }));

  it("shows each market as a card: its short title, the Yes chance in large figures, and Yes and No with their prices", async () => {
    await list([sales, count]);
    expect(cards()).toEqual([
      { title: "Packs sold today above $12,000?", chance: "50%", sides: ["Yes 50¢", "No 50¢"] },
      { title: "More than 300 packs today?", chance: "66%", sides: ["Yes 66¢", "No 34¢"] },
    ]);
    expect(node.querySelector(".mk.lead .mk-title")?.textContent).toBe("Packs sold today above $12,000?");
    expect(node.querySelector(".mk .mk-meta")?.textContent).toBe("Closes in 9h 0m");
  });
  it("keeps the rules and the on-chain question out of the list", async () => {
    await list([sales, count]);
    expect(node.textContent).not.toContain("Check it");
    expect(node.textContent).not.toContain(sales.rule.text);
    expect(node.textContent).not.toContain(sales.title);
  });
  it("opens a market's own screen from its card, and from Yes or No with that side's bet ready (ticket 99)", async () => {
    await list([sales, count]);
    const second = node.querySelectorAll(".mk")[1];
    const links = [...(second?.querySelectorAll<HTMLAnchorElement>("a") ?? [])].map((a) => [
      a.querySelector(".mk-title")?.textContent ?? a.textContent,
      a.getAttribute("href"),
    ]);
    expect(links).toEqual([
      ["More than 300 packs today?", "/predictions/count"],
      ["Yes 66¢", "/predictions/count?side=yes"],
      ["No 34¢", "/predictions/count?side=no"],
    ]);
    expect(node.querySelector(".answer-keys, .pb-panel, input")).toBeNull();
  });
  it("narrows the list with a chip, and offers all again when a chip has none", async () => {
    await list([sales, count]);
    const chips = [...node.querySelectorAll(".chips button")].map((b) => b.textContent);
    expect(chips).toEqual(["All", "Closing soon", "Sales", "Packs", "New"]);
    await click("Packs");
    expect(cards().map((c) => c.title)).toEqual(["More than 300 packs today?"]);
    expect(node.querySelector('.chips button[aria-pressed="true"]')?.textContent).toBe("Packs");
    await click("New");
    expect(cards()).toEqual([]);
    expect(node.textContent).toContain("No new markets right now.");
    await click("Show all");
    expect(cards()).toHaveLength(2);
  });
  it("judges Closing soon when it is tapped, so no card leaves the list while the Player reads", async () => {
    const later = {
      ...count,
      market: "later",
      title: buildTitle({ kind: "count", day: "2026-12-01", threshold: 900 }),
      end: NOW + 8 * 3600,
    };
    await list([count, later]);
    await click("Closing soon");
    expect(cards().map((c) => c.title)).toEqual(["More than 300 packs today?"]);
    // two and a half hours on, the later market has under 6 hours left, but the list the Player chose stays as it was
    await list([count, later], NOW + 2.5 * 3600);
    expect(cards().map((c) => c.title)).toEqual(["More than 300 packs today?"]);
    await click("Closing soon");
    expect(cards().map((c) => c.title)).toEqual(["More than 300 packs today?", "More than 900 packs today?"]);
  });
  it("shows the Yes and No coins, one sentence and the main way to the packs when no market is open", async () => {
    await list([]);
    const coins = [...node.querySelectorAll<HTMLImageElement>(".mk-empty-coins img")].map((i) =>
      i.getAttribute("src"),
    );
    expect(coins).toEqual(["/guide/coin-no.webp", "/guide/coin-yes.webp"]);
    expect(node.querySelector('[role="status"]')?.textContent).toBe("No markets are open right now.");
    const way = node.querySelector<HTMLAnchorElement>('a[href="/"]');
    expect([way?.textContent, way?.classList.contains("primary")]).toEqual(["Rip a pack", true]);
    expect(node.querySelector(".chips")).toBeNull();
  });
  it("refreshes prices in place: the same cards, in the same order, with the new figures", async () => {
    await list([sales, count]);
    const before = [...node.querySelectorAll(".mk")];
    await list([sales, { ...count, yes: 10_000_000 }]);
    const after = [...node.querySelectorAll(".mk")];
    expect(after).toHaveLength(2);
    expect(after.every((card, i) => card === before[i])).toBe(true);
    expect(cards()[1]?.chance).toBe("50%");
  });
});
