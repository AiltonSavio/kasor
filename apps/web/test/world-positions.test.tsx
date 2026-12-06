// @vitest-environment happy-dom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { YourPositions } from "../src/components/PositionsScreen";
import type { HeldWorldBet } from "../src/lib/pm/worldBets";

const NOW = Math.floor(Date.now() / 1000);
const bet = (over: Partial<HeldWorldBet>): HeldWorldBet => ({
  outside: true,
  market: "world:g-0",
  marketId: "g-0",
  title: "Will the Lakers beat the Thunder?",
  kind: "nba",
  side: "yes",
  winner: 0,
  won: false,
  end: NOW + 3600,
  shares: 10_000_000n,
  spent: 5_000_000n,
  entry: 500_000n,
  placedAt: BigInt(NOW - 60),
  ...over,
});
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
const show = (bets: HeldWorldBet[]) =>
  act(async () =>
    root.render(
      <YourPositions
        owner="ana"
        restoring={false}
        holdings={{ owner: "ana", held: [], unlinked: [], closed: {} }}
        connect={() => {}}
        simulated={{ bets, open: [] }}
      />,
    ),
  );
const section = (title: string) =>
  [...node.querySelectorAll("section")].find((s) => s.querySelector("h2")?.textContent === title);

describe("a simulated bet on Your positions (ticket 171)", () => {
  it("shows an open bet under Open, marked as simulated, with no way to claim", async () => {
    await show([bet({})]);
    const open = section("Open");
    expect(open?.querySelector(".mk-venue")?.textContent).toBe("World · Simulated");
    expect(open?.textContent).toContain("10 shares");
    expect(node.textContent).not.toContain("Claim");
    expect(section("To claim")).toBeUndefined();
  });

  it("shows a bet that won as Won under Ended: it is paid into play money, so there is nothing to claim", async () => {
    await show([bet({ winner: 1, won: true, end: NOW - 3600 })]);
    expect(section("To claim")).toBeUndefined();
    expect(section("Ended")?.textContent).toContain("Won");
    expect(node.textContent).not.toContain("Claim");
  });

  it("shows a bet that lost as Lost, and does not link to a market that has closed", async () => {
    await show([bet({ winner: 2, end: NOW - 3600 })]);
    expect(section("Ended")?.textContent).toContain("Lost");
    expect(node.querySelector("a.mk-open")).toBeNull();
  });

  it("links an open bet to its market's screen", async () => {
    await show([bet({})]);
    expect(node.querySelector("a.mk-open")?.getAttribute("href")).toBe("/predictions/world%3Ag-0");
  });
});
