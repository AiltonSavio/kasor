// @vitest-environment happy-dom
import { act } from "react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { LANDING_WAIT_MS } from "../src/components/RipOverlay";
import { RipProvider, useRip } from "../src/components/RipProvider";
import type { Rip3DProps } from "../src/components/rip3d/Rip3D";
import type { Reveal } from "../src/lib/flow";
import type { Pack } from "../src/lib/packs";
import { createRoot, type Root } from "./helpers/dataRoot";

const seen: Rip3DProps[] = [];
vi.mock("../src/components/rip3d/Rip3D", () => ({
  Rip3D: (p: Rip3DProps) => {
    seen.push(p);
    return <div className="rip3d" />;
  },
}));
vi.mock("../src/lib/ripDetails", async (original) => ({
  ...(await original<typeof import("../src/lib/ripDetails")>()),
  fetchRipFacts: async () => [
    { label: "Year", value: "2023" },
    { label: "Grade", value: "PSA 10" },
  ],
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
  await act(async () => vi.advanceTimersByTime(LANDING_WAIT_MS * 3));
  expect(loads).toHaveLength(1);
});

it("loads the Card's screen with its token checkout when the move to it never arrives", async () => {
  const rip = rips.begin(PACK, { walletName: "Seeker", session: "s".repeat(32) });
  await act(async () => rip.deliver(REVEAL, () => undefined));
  await act(async () => vi.advanceTimersByTime(LANDING_WAIT_MS + 500));
  expect(seen.at(-1)?.cardHref).toBe(`/cards/${CARD}?session=${"s".repeat(32)}`);
  expect(loads).toEqual([`/cards/${CARD}?session=${"s".repeat(32)}`]);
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

it("focuses the delivered Card once when the opening releases the page, even on instant Skip", async () => {
  await act(async () =>
    root.render(
      <RipProvider>
        <Grab />
        <main className="inspection">
          <h1 tabIndex={-1}>Houndstone</h1>
        </main>
      </RipProvider>,
    ),
  );
  const title = host.querySelector("h1");
  const focus = vi.fn();
  title?.addEventListener("focus", focus);
  await deliverWithoutArriving();
  expect(focus).not.toHaveBeenCalled();
  act(() => {
    seen.at(-1)?.onHandOver();
    seen.at(-1)?.onDone();
  });
  expect(document.activeElement).toBe(title);
  expect(focus).toHaveBeenCalledTimes(1);
});

it("plays all three confirmed details again after a solo Card has landed", async () => {
  await act(async () => rips.begin(PACK).fail());
  await deliverWithoutArriving();
  expect(seen.at(-1)).not.toHaveProperty("repeat", true);
  act(() => {
    seen.at(-1)?.onHandOver();
    seen.at(-1)?.onDone();
  });
  await deliverWithoutArriving();
  setURL(`https://app.test/cards/${CARD}`);
  await act(async () => vi.advanceTimersByTime(LANDING_WAIT_MS));
  expect(seen.at(-1)).not.toHaveProperty("repeat", true);
  expect(seen.at(-1)?.card?.details).toEqual([
    { label: "Year", value: "2023" },
    { label: "Condition", value: "PSA 10" },
    { label: "Rarity", value: "Common", tier: "common" },
  ]);
});

it("waits for the right Card, then allows a static landing when there is no artwork", async () => {
  const destination = document.createElement("div");
  destination.className = "card-page-slab";
  destination.dataset.card = "previous";
  destination.innerHTML = '<div class="slab-empty"></div>';
  host.appendChild(destination);
  await deliverWithoutArriving();
  await act(async () => vi.advanceTimersByTime(160));
  expect(seen.at(-1)?.landingReady).toBeFalsy();
  destination.dataset.card = CARD;
  setURL(`https://app.test/cards/${CARD}`);
  await act(async () => vi.advanceTimersByTime(160));
  expect(seen.at(-1)?.landingReady).toBe(true);
  expect(seen.at(-1)?.card?.name).toBe("Houndstone");
  expect(seen.at(-1)?.getSlabRect()).toBeUndefined();
});

it("lands on a slab the page draws itself and stays ready for a tear past the landing timeout", async () => {
  const card = { ...REVEAL.card, imageUrl: "/slab-glimmer-otter.webp" };
  // Another app's checkout window draws the Card's slab on its own page, as this one does.
  await act(async () =>
    root.render(
      <RipProvider>
        <Grab />
        <div className="card-page-slab checkout-slab" data-card={card.address}>
          {/* biome-ignore lint/performance/noImgElement: the checkout window's own slab, as it draws it */}
          <img className="slab" src={card.imageUrl} alt={card.name} />
        </div>
      </RipProvider>,
    ),
  );
  const img = host.querySelector(".checkout-slab img");
  if (!img) throw new Error("Missing the page's slab artwork");
  Object.defineProperties(img, { complete: { value: true }, naturalWidth: { value: 600 } });
  await act(async () => {
    const rip = rips.begin(PACK, { stayOnPage: true, stage: "opening" });
    rip.deliver({ ...REVEAL, card }, () => undefined);
  });
  await act(async () => vi.advanceTimersByTime(200));
  expect(seen.at(-1)?.getSlabRect()).toBeDefined();
  await act(async () => vi.advanceTimersByTime(LANDING_WAIT_MS));
  expect(seen.at(-1)?.card?.imageUrl).toBe(card.imageUrl);
});

it("gives the scene the Card as soon as its art is known, while the slab on the Card's screen still loads", async () => {
  const card = { ...REVEAL.card, imageUrl: "/slab-glimmer-otter.webp" };
  await act(async () =>
    root.render(
      <RipProvider>
        <Grab />
        <div className="card-page-slab" data-card={card.address}>
          {/* biome-ignore lint/performance/noImgElement: the Card screen's slab, still loading */}
          <img className="slab" src={card.imageUrl} alt={card.name} />
        </div>
      </RipProvider>,
    ),
  );
  await act(async () => rips.begin(PACK, { stage: "opening" }).deliver({ ...REVEAL, card }, () => undefined));
  await act(async () => vi.advanceTimersByTime(200));
  expect(seen.at(-1)?.landingReady).toBe(true);
  expect(seen.at(-1)?.card?.imageUrl).toBe(card.imageUrl);
  expect(seen.at(-1)?.getSlabRect()).toBeUndefined();
});
