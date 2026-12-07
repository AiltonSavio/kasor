// @vitest-environment happy-dom
import { act } from "react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { newDataClient } from "../src/lib/data/client";
import { marketListRead, useMarket } from "../src/lib/data/markets";
import { restoreSavedVisit, saveVisit } from "../src/lib/data/savedVisit";
import type { Market } from "../src/lib/pm/market";
import { createRoot, type Root } from "./helpers/dataRoot";

const now = Math.floor(Date.now() / 1000);
const market = {
  title: "Will it happen?",
  market: "63o6Jd6w2jLgHk97hx2Ly5F8WxpKVt1WfAEEXqv5W3Yp",
  start: now - 3600,
  end: now + 43_200,
  last: now - 3600,
  yes: 10_000_000,
  no: 10_000_000,
  liquidity: 120_000,
  winner: 0,
} as unknown as Market;

let root: Root;
let state: ReturnType<typeof useMarket>["state"] | undefined;
function Screen() {
  state = useMarket(market.market).state;
  return null;
}
function device() {
  const items = new Map<string, string>();
  return {
    getItem: (k: string) => items.get(k) ?? null,
    setItem: (k: string, v: string) => void items.set(k, v),
    removeItem: (k: string) => void items.delete(k),
  };
}

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  // The market's own read stays on its way.
  vi.stubGlobal("fetch", () => new Promise(() => undefined));
  root = createRoot(document.createElement("div"));
});
afterEach(() => {
  act(() => root.unmount());
  vi.unstubAllGlobals();
});

it("does not draw a market from the list saved on the last visit, where a bet would be quoted on old prices", async () => {
  const last = newDataClient();
  last.setQueryData(marketListRead().queryKey, { markets: [market] }, { updatedAt: Date.now() - 3_600_000 });
  const store = device();
  saveVisit(last, store, { version: "v", owner: undefined });
  restoreSavedVisit(root.client, store, { version: "v", owner: undefined });

  await act(async () => root.render(<Screen />));
  expect(state).toEqual({ kind: "loading" });
});

it("draws it from a list read on this visit while its own read is on its way", async () => {
  root.client.setQueryData(marketListRead().queryKey, { markets: [market] });
  await act(async () => root.render(<Screen />));
  expect(state).toEqual({ kind: "open", market });
});
