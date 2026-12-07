// @vitest-environment happy-dom
import { act } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { MarketFeed } from "../src/components/PredictionsBoard";
import { WORLD_SPURS } from "../src/lib/pm/fixtureMarkets";
import type { Market } from "../src/lib/pm/market";
import { buildTitle } from "../src/lib/pm/rules";
import { createRoot, type Root } from "./helpers/dataRoot";

const NOW = Date.UTC(2026, 11, 6, 15) / 1000;
const own: Market = {
  title: buildTitle({ kind: "count", day: "2026-12-06", threshold: 300 }),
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
const world: Market = { ...(WORLD_SPURS as Market), start: NOW - 3600, end: NOW + 3 * 3600 };

let node: HTMLDivElement;
let root: Root;
const answer = (routes: Record<string, () => Response>) =>
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string) => {
      const route = Object.entries(routes).find(([path]) => String(url).startsWith(path));
      if (!route) return new Response("{}", { status: 404 });
      return route[1]();
    }),
  );
const json =
  (body: unknown, status = 200) =>
  () =>
    new Response(JSON.stringify(body), { status });

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(NOW * 1000);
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
  vi.useRealTimers();
});
const render = async () => {
  await act(async () => root.render(<MarketFeed />));
  await act(async () => {
    await new Promise((r) => setTimeout(r, 20));
  });
};
const titles = () => [...node.querySelectorAll(".mk-title")].map((t) => t.textContent);

describe("on devnet the Predictions list holds Kasor's markets and the World preview's (ticket 171)", () => {
  it("lists both, soonest first, each World one marked", async () => {
    answer({
      "/api/pm/markets": json({ markets: [own] }),
      "/api/pm/world": json({ markets: [world], results: {} }),
    });
    await render();
    expect(titles()).toEqual([
      "World · SimulatedWill the Spurs beat the Pelicans?",
      "More than 300 packs today?",
    ]);
    expect(node.querySelectorAll(".mk-venue")).toHaveLength(1);
  });

  it("keeps Kasor's markets when the preview cannot be read", async () => {
    answer({
      "/api/pm/markets": json({ markets: [own] }),
      "/api/pm/world": json({ error: "x" }, 503),
    });
    await render();
    expect(titles()).toEqual(["More than 300 packs today?"]);
    expect(node.querySelector("[role=alert]")).toBeNull();
  });
});
