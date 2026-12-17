// @vitest-environment happy-dom
import { act } from "react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { newDataClient } from "../src/lib/data/client";
import { freshPackTerms, packListRead, usePackList } from "../src/lib/data/packs";
import { restoreSavedVisit, saveVisit } from "../src/lib/data/savedVisit";
import { CATEGORIES, type Pack, packOffer } from "../src/lib/packs";
import { createRoot, type Root } from "./helpers/dataRoot";

const pack = (price: number): Pack => ({
  code: "pokemon_25",
  name: "Pokémon Meadow",
  category: CATEGORIES[0],
  price,
  buybackPct: 0.85,
  isPublic: true,
  tiers: [{ key: "common", odds: 1, from: 0, to: price, stock: 10 }],
});

let root: Root;
let seen: { saved: boolean; price?: number; freshFailed?: boolean }[];
function Probe() {
  const { packs, saved, freshFailed } = usePackList();
  seen.push({ saved, price: packs?.[0]?.price, ...(freshFailed ? { freshFailed } : {}) });
  return null;
}
const emptyStore = { getItem: () => null, setItem: () => undefined, removeItem: () => undefined };

beforeEach(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  seen = [];
  root = createRoot(document.createElement("div"));
});
afterEach(() => {
  act(() => root.unmount());
  vi.unstubAllGlobals();
});

it("marks the pack list saved on the last visit until this visit's read lands, so no price is borrowed from it", async () => {
  const items = new Map<string, string>();
  const store = {
    getItem: (k: string) => items.get(k) ?? null,
    setItem: (k: string, v: string) => void items.set(k, v),
    removeItem: (k: string) => void items.delete(k),
  };
  const last = newDataClient();
  last.setQueryData(packListRead().queryKey, [pack(20)], { updatedAt: Date.now() - 3_600_000 });
  saveVisit(last, store, { version: "v", owner: undefined });
  restoreSavedVisit(root.client, store, { version: "v", owner: undefined });
  let answer: (r: Response) => void = () => undefined;
  vi.stubGlobal("fetch", () => new Promise<Response>((resolve) => (answer = resolve)));

  await act(async () => root.render(<Probe />));
  expect(seen.at(-1)).toEqual({ saved: true, price: 20 });

  await act(async () => answer(Response.json({ packs: [pack(25)] })));
  expect(seen.at(-1)).toEqual({ saved: false, price: 25 });
});

it("reads again a list older than this visit with no saved copy behind it, such as the one the page was served with", async () => {
  restoreSavedVisit(root.client, emptyStore, { version: "v", owner: undefined });
  root.client.setQueryData(packListRead().queryKey, [pack(20)], { updatedAt: Date.now() - 1_000 });
  const asked = vi.fn(async () => Response.json({ packs: [pack(25)] }));
  vi.stubGlobal("fetch", asked);

  await act(async () => root.render(<Probe />));
  await act(async () => undefined);
  expect(asked).toHaveBeenCalledTimes(1);
  expect(seen.at(-1)).toEqual({ saved: false, price: 25 });
});

it("says the list could not be read when this visit's read fails behind a saved copy, never reading for good", async () => {
  vi.useFakeTimers();
  restoreSavedVisit(root.client, emptyStore, { version: "v", owner: undefined });
  root.client.setQueryData(packListRead().queryKey, [pack(20)], { updatedAt: Date.now() - 1_000 });
  vi.stubGlobal("fetch", async () => Response.json({}, { status: 503 }));

  await act(async () => root.render(<Probe />));
  await act(async () => vi.advanceTimersByTimeAsync(60_000));
  vi.useRealTimers();
  expect(seen.at(-1)).toEqual({ saved: true, price: 20, freshFailed: true });
});

it("reads a pack's price, stock and offer afresh for a Draw, past a list the cache already holds", async () => {
  root.client.setQueryData(packListRead().queryKey, [pack(20)]);
  const listed = { ...pack(25), tiers: [{ ...pack(25).tiers[0], stock: 0 }] };
  vi.stubGlobal("fetch", async () => Response.json({ packs: [listed] }));
  expect(await freshPackTerms(root.client, "pokemon_25")).toEqual({
    price: 25_000_000n,
    inStock: false,
    offer: packOffer(listed),
  });
  expect(await freshPackTerms(root.client, "onepiece_25")).toBeUndefined();
});
