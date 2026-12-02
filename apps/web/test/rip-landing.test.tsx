// @vitest-environment happy-dom
// Ticket 118 (Ailton's Seeker, 2026-12-02): the Card was delivered, but the router's move to the Card's screen never committed,
// and the rip waited on "Your Card is on its way" for over 10 minutes. A rip whose move does not arrive must not wait forever.
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { LANDING_WAIT_MS, RipProvider, useRip } from "../src/components/RipProvider";
import type { Rip3DProps } from "../src/components/rip3d/Rip3D";
import type { Reveal } from "../src/lib/flow";
import type { Pack } from "../src/lib/packs";

const seen: Rip3DProps[] = [];
vi.mock("../src/components/rip3d/Rip3D", () => ({
  Rip3D: (p: Rip3DProps) => {
    seen.push(p);
    return <div className="rip3d" />;
  },
}));
vi.mock("../src/lib/useMarketPrices", () => ({ useMarketPrices: () => ({ prices: {}, stats: {} }) }));
vi.mock("../src/lib/ripDetails", async (original) => ({
  ...(await original<typeof import("../src/lib/ripDetails")>()),
  fetchRipFacts: async () => [],
}));

const PACK = { code: "pokemon_25", name: "Pokémon Pack", category: { label: "Pokémon" }, price: 25 } as Pack;
const CARD = "7ZixAQiqezZ88PPvMk8ngFEpXppoUe8AphTKpmCaFy21";
const REVEAL: Reveal = {
  packType: "pokemon_25",
  buyback: 13_600_000n,
  buybackEndsAt: undefined,
  card: { address: CARD, name: "Houndstone", imageUrl: "", insuredValue: 16, rarity: "Common" },
};

let host: HTMLElement;
let root: Root;
let rips: ReturnType<typeof useRip>;
let loads: string[];
const setURL = (url: string) =>
  (window as unknown as { happyDOM: { setURL: (url: string) => void } }).happyDOM.setURL(url);
function Grab() {
  rips = useRip();
  return null;
}

beforeEach(async () => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  vi.useFakeTimers();
  seen.length = 0;
  loads = [];
  setURL("https://app.test/");
  vi.spyOn(window.location, "assign").mockImplementation((url) => void loads.push(String(url)));
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
  await act(async () =>
    root.render(
      <RipProvider>
        <Grab />
      </RipProvider>,
    ),
  );
});

afterEach(() => {
  act(() => root.unmount());
  host.remove();
  vi.useRealTimers();
  vi.restoreAllMocks();
});

const deliverWithoutArriving = async () => {
  const rip = rips.begin(PACK, { walletName: "Seeker" });
  // the router takes the move and never commits it: the address stays on the packs
  await act(async () => rip.deliver(REVEAL, () => undefined));
};

it("says where the Card is and loads the Card's screen itself when the move to it never arrives", async () => {
  await deliverWithoutArriving();
  await act(async () => vi.advanceTimersByTime(LANDING_WAIT_MS - 500));
  expect(seen.at(-1)?.cardHref).toBeUndefined();
  expect(loads).toEqual([]);
  await act(async () => vi.advanceTimersByTime(1000));
  expect(seen.at(-1)?.cardHref).toBe(`/cards/${CARD}`);
  expect(loads).toEqual([`/cards/${CARD}`]);
  // once: the page load is in flight, it is not asked for again
  await act(async () => vi.advanceTimersByTime(LANDING_WAIT_MS * 3));
  expect(loads).toHaveLength(1);
});

it("lands without the slab once the Card's screen is the page but its slab is not drawn", async () => {
  await deliverWithoutArriving();
  setURL(`https://app.test/cards/${CARD}`);
  await act(async () => vi.advanceTimersByTime(LANDING_WAIT_MS - 500));
  expect(seen.at(-1)?.card).toBeUndefined();
  await act(async () => vi.advanceTimersByTime(1000));
  expect(seen.at(-1)?.card?.name).toBe("Houndstone");
  expect(seen.at(-1)?.cardHref).toBeUndefined();
  expect(loads).toEqual([]);
});
