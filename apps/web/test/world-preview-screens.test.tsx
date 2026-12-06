// @vitest-environment happy-dom
import { act, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { MarketFeed } from "../src/components/PredictionsBoard";
import { WORLD_BITCOIN, WORLD_SPURS } from "../src/lib/pm/fixtureMarkets";
import type { Market } from "../src/lib/pm/market";
import { buildTitle } from "../src/lib/pm/rules";

vi.mock("../src/components/Dialog", () => ({
  Dialog: ({ open, title, children }: { open: boolean; title: string; children: ReactNode }) =>
    open ? (
      <div role="dialog" aria-label={title}>
        {children}
      </div>
    ) : null,
}));

const { BetSheet } = await import("../src/components/BetSheet");
const { MarketPanel } = await import("../src/components/MarketPanel");
const { MarketRules } = await import("../src/components/MarketScreen");

const NOW = Date.UTC(2026, 10, 27, 12) / 1000;
const own: Market = {
  title: buildTitle({ kind: "count", day: "2026-11-27", threshold: 300 }),
  market: "own-300",
  start: NOW - 3600,
  end: NOW + 12 * 3600,
  last: NOW - 3600,
  yes: 10_000_000,
  no: 10_000_000,
  liquidity: 120_000,
  winner: 0,
  creator: "creator",
  mint: "currency",
};
const world = WORLD_SPURS as Market;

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
  document.body.append(node);
  root = createRoot(node);
});
afterEach(() => {
  act(() => root.unmount());
  node.remove();
  vi.unstubAllGlobals();
});

const list = (markets: Market[]) =>
  act(async () => root.render(<MarketFeed fixture={{ markets, now: NOW }} />));
const cards = () => [...node.querySelectorAll(".mk")];

describe("the market card (ticket 171)", () => {
  it("marks a World preview market with its chip, and draws its subject on the card's right side", async () => {
    await list([world, own]);
    const [spurs] = cards();
    expect(spurs?.querySelector(".mk-venue")?.textContent).toBe("World · Simulated");
    const art = spurs?.querySelector<HTMLImageElement>(".mk-pic img.mk-art-subject");
    expect(art?.getAttribute("src")).toBe("/markets/subject-basketball.webp");
    expect(spurs?.querySelector(".mk-title")?.textContent).toContain("Will the Spurs beat the Pelicans?");
  });

  it("draws the coin for a crypto round and gives no market a second set of components", async () => {
    await list([WORLD_BITCOIN as Market]);
    expect(node.querySelector(".mk-pic img")?.getAttribute("src")).toBe("/markets/subject-crypto.webp");
    expect(node.querySelectorAll("li.mk")).toHaveLength(1);
  });

  it("draws Kasor's own market on the real pack art, with no chip and no price printed on it", async () => {
    await list([own]);
    const card = cards()[0];
    expect(card?.querySelector(".mk-venue")).toBeNull();
    expect(card?.querySelector(".mk-pic img")?.getAttribute("src")).toBe("/packs/scene/pokemon-25.webp");
    expect(card?.textContent).not.toContain("$25");
    expect(card?.querySelector(".mk-pouch")).toBeNull();
  });

  it("links a World card to its own screen and its Yes and No to a side", async () => {
    await list([world]);
    expect(node.querySelector("a.mk-open")?.getAttribute("href")).toBe(
      "/predictions/world%3Afixture-spurs-0",
    );
    expect([...node.querySelectorAll(".mk-sides a")].map((a) => a.getAttribute("href"))).toEqual([
      "/predictions/world%3Afixture-spurs-0?side=yes",
      "/predictions/world%3Afixture-spurs-0?side=no",
    ]);
  });
});

describe("the bet sheet and panel on a World preview market (ticket 171)", () => {
  const sheet = (market: Market, balance = 100_000_000n) =>
    act(async () =>
      root.render(
        <BetSheet
          market={market}
          side="yes"
          now={NOW}
          wallet
          balance={balance}
          connect={() => {}}
          onBet={async () => ({ placed: false, maybe: false })}
          onPlaced={() => {}}
          onClose={() => {}}
        />,
      ),
    );

  it("says Play money $100, Simulated bet under the amount, and Place bet · $5", async () => {
    await sheet(world);
    expect(node.querySelector(".bs-balance")?.textContent).toBe("Play money $100");
    expect(node.querySelector(".bs-amount")?.textContent).toBe("$5");
    expect(node.querySelector(".bs-play")?.textContent).toBe("Simulated bet");
    expect(node.querySelector(".bs-place")?.textContent).toBe("Place bet · $5");
    expect(node.textContent).not.toContain("Get devnet USDC");
  });

  it("says nothing of play money on a market of Kasor's own", async () => {
    await sheet(own, 48_000_000n);
    expect(node.querySelector(".bs-balance")?.textContent).toBe("Balance $48");
    expect(node.querySelector(".bs-play")).toBeNull();
  });

  it("refuses a bet for more than the play money left, with no USDC to add", async () => {
    await sheet(world, 3_000_000n);
    expect(node.querySelector(".bs-check")?.textContent).toContain("short of play money");
    expect(node.textContent).not.toContain("Add USDC");
  });

  it("the wide panel says the same", async () => {
    await act(async () =>
      root.render(
        <MarketPanel
          market={world}
          side="yes"
          onSide={() => {}}
          now={NOW}
          wallet
          balance={100_000_000n}
          connect={() => {}}
          onBet={async () => ({ placed: false, maybe: false })}
          onPlaced={() => {}}
        />,
      ),
    );
    expect(node.textContent).toContain("Play money $100");
    expect(node.querySelector(".bp-play")?.textContent).toBe("Simulated bet");
    expect(node.querySelector(".bs-place, .bs-place")?.textContent).toBe("Place bet · $5");
  });
});

describe("a World preview market's Rules (ticket 171)", () => {
  it("says it is simulated and that the prices and result come from the same market on Polymarket, read through Jupiter", async () => {
    await act(async () => root.render(<MarketRules market={world} />));
    const text = node.querySelector(".ms-rule-text")?.textContent ?? "";
    expect(text).toContain("Simulated. Real World bets open when World gives Kasor access.");
    expect(text).toContain("same market on Polymarket, read through Jupiter");
    expect(node.querySelector(".mk-source")?.textContent).toBe("Data from Polymarket, read through Jupiter.");
  });
});
