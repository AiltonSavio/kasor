// @vitest-environment happy-dom
import { act } from "react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { GET as ownMarkets } from "../src/app/api/pm/markets/route";
import { HomeMarkets } from "../src/components/HomeMarkets";
import { MarketFeed } from "../src/components/PredictionsBoard";
import { TradeTicket } from "../src/components/TradeTicket";
import { SPEC_LIMITS } from "../src/lib/borrow";
import { NETWORK } from "../src/lib/config";
import { pmMarket } from "../src/lib/pm/fixtureMarkets";
import { offeredMarket } from "../src/server/offeredMarket";
import { createRoot, type Root } from "./helpers/dataRoot";

vi.hoisted(() => {
  vi.stubEnv("NEXT_PUBLIC_NETWORK", "mainnet");
  vi.stubEnv("NEXT_PUBLIC_PM_CREATOR", "So11111111111111111111111111111111111111112");
});

const closeTime = Math.floor(Date.now() / 1000) + 3600;
function event(provider: string) {
  return {
    eventId: provider === "polymarket" ? "POLY-123" : "KX-123",
    category: "sports",
    metadata: { title: provider === "polymarket" ? "Heat vs. Pacers" : "Other venue game" },
    markets: ["Heat", "Pacers"].map((title, i) => ({
      marketId: provider + i,
      title,
      provider,
      closeTime,
      status: "open",
      sportsMarketType: "moneyline",
      pricing: { buyYesPriceUsd: 500000 },
    })),
  };
}
let node: HTMLDivElement;
let root: Root;
const reads: string[] = [];
beforeEach(() => {
  reads.length = 0;
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal("matchMedia", () => ({ matches: false, addEventListener() {}, removeEventListener() {} }));
  vi.stubGlobal("fetch", async (url: string) => {
    reads.push(String(url));
    if (url === "/api/predict/events")
      return Response.json({ events: [event("polymarket"), event("kalshi")] });
    if (url === "/api/pm/markets")
      return Response.json({ markets: [{ ...pmMarket("own", "Kasor test market", 3600), end: closeTime }] });
    return Response.json({}, { status: 404 });
  });
  node = document.createElement("div");
  root = createRoot(node);
});
afterEach(() => {
  act(() => root.unmount());
  vi.unstubAllGlobals();
});
const screens = {
  Predictions: () => <MarketFeed />,
  home: () => <HomeMarkets />,
  "trade ticket": () => (
    <TradeTicket
      reveal={{
        packType: "pokemon_25",
        buyback: 51_000_000n,
        buybackEndsAt: new Date((closeTime + 86400) * 1000),
        card: {
          address: "So11111111111111111111111111111111111111112",
          name: "Test Card",
          rarity: "Common",
          imageUrl: "/x.webp",
          insuredValue: 60,
        },
      }}
      busy={false}
      limits={SPEC_LIMITS}
      selection={{ tab: "predictions" }}
      error={undefined}
      onBorrow={() => {
        throw Error("unexpected borrow");
      }}
      onBack={() => {}}
    />
  ),
};
it.each(Object.entries(screens))(
  "on mainnet %s offers Jupiter's open Polymarket events from the wallet",
  async (_, screen) => {
    expect(NETWORK).toBe("mainnet");
    await act(async () => root.render(screen()));
    await vi.waitFor(() =>
      expect(node.querySelector('a[href="https://jup.ag/prediction/POLY-123"]')?.textContent).toContain(
        "Heat vs. Pacers",
      ),
    );
    expect(node.textContent).not.toMatch(/Kasor test market|Other venue game|World · Simulated/);
    expect(reads).toContain("/api/predict/events");
    expect(reads.filter((path) => path.startsWith("/api/pm/"))).toEqual([]);
  },
);

it("keeps the Kasor feed empty even with a pm-AMM creator configured", async () => {
  const response = await ownMarkets();
  expect(response.status).toBe(200);
  expect(await response.json()).toEqual({ markets: [] });
  expect(await offeredMarket("So11111111111111111111111111111111111111112")).toBeUndefined();
  expect(reads).toEqual([]);
});
