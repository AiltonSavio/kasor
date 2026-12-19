// @vitest-environment happy-dom
import { act } from "react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { RipProvider, useRip } from "../src/components/RipProvider";
import type { Rip3DProps } from "../src/components/rip3d/Rip3D";
import type { Reveal } from "../src/lib/flow";
import type { Pack } from "../src/lib/packs";
import { cardCheckoutPath } from "../src/lib/routes";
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
  fetchRipFacts: async () => [{ label: "Grade", value: "PSA 10" }],
}));

const PACK = { code: "pokemon_25", name: "Pokémon Pack", category: { label: "Pokémon" }, price: 25 } as Pack;
const CARD = "7ZixAQiqezZ88PPvMk8ngFEpXppoUe8AphTKpmCaFy21";
const IMAGE = "https://nft.collectorcrypt.com/bronzong.png";
const REVEAL: Reveal = {
  packType: "pokemon_25",
  buyback: 27_000_000n,
  buybackEndsAt: undefined,
  card: { address: CARD, name: "Bronzong", imageUrl: IMAGE, insuredValue: 30, rarity: "Uncommon" },
};
const SESSION = "e785d068cc21456d823eb73f05ee34b1";
const SHELF = "https://app.test/tokens/BRS?pack=pokemon_25";
const CARD_SCREEN = `https://app.test${cardCheckoutPath(CARD, SESSION)}`;

let host: HTMLElement | undefined;
let root: Root | undefined;
let rips: ReturnType<typeof useRip>;
const setURL = (url: string) =>
  (window as unknown as { happyDOM: { setURL: (url: string) => void } }).happyDOM.setURL(url);
function Grab() {
  rips = useRip();
  return null;
}
/** A new document at `url`: everything the last one held in memory is gone, as after a full page load. */
async function load(url: string) {
  if (root) act(() => root?.unmount());
  host?.remove();
  for (const slab of document.querySelectorAll(".card-page-slab")) slab.remove();
  setURL(url);
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
  await act(async () =>
    root?.render(
      <RipProvider>
        <Grab />
      </RipProvider>,
    ),
  );
}
/** The Card's screen draws its slab with the Card's picture loaded. */
async function slabDrawn() {
  const slab = document.createElement("div");
  slab.className = "card-page-slab";
  slab.dataset.card = CARD;
  const img = document.createElement("img");
  img.className = "slab";
  Object.defineProperty(img, "complete", { value: true });
  Object.defineProperty(img, "naturalWidth", { value: 400 });
  slab.appendChild(img);
  document.body.appendChild(slab);
  await act(async () => vi.dynamicImportSettled());
  await act(async () => vi.advanceTimersByTime(200));
}
/** A token Pack paid and opened on the token page; its Card is delivered and the page moves to the Card's screen. */
async function deliver(options: { stayOnPage?: boolean } = {}) {
  const rip = rips.begin(PACK, { walletName: "Seeker", session: SESSION, sealName: "BRS", ...options });
  await act(async () => rip.setStage("opening"));
  await act(async () => rip.deliver(REVEAL, () => undefined));
}

beforeEach(async () => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  vi.useFakeTimers();
  seen.length = 0;
  sessionStorage.clear();
  vi.spyOn(window.location, "assign").mockImplementation(() => undefined);
  await load(SHELF);
});

afterEach(() => {
  act(() => root?.unmount());
  host?.remove();
  root = undefined;
  host = undefined;
  for (const slab of document.querySelectorAll(".card-page-slab")) slab.remove();
  vi.useRealTimers();
  vi.restoreAllMocks();
});

it("plays the reveal on the Card's screen when the move there became a full page load", async () => {
  await deliver();
  seen.length = 0;
  await load(CARD_SCREEN);
  await slabDrawn();
  const shown = seen.at(-1);
  expect(shown?.stage).toBe("delivered");
  expect(shown?.sealName).toBe("BRS");
  expect(shown?.price).toBe(25);
  expect(shown?.card).toMatchObject({ name: "Bronzong", imageUrl: IMAGE });
});

it("plays it once: a reload once the reveal has handed over shows the Card's screen alone", async () => {
  await deliver();
  await load(CARD_SCREEN);
  await slabDrawn();
  await act(async () => {
    seen.at(-1)?.onHandOver();
    seen.at(-1)?.onDone();
  });
  seen.length = 0;
  await load(CARD_SCREEN);
  await slabDrawn();
  expect(seen).toEqual([]);
});

it("plays it on no other page, not a minute after delivery, and not for a rip that stays on its own page", async () => {
  await deliver();
  seen.length = 0;
  await load("https://app.test/cards");
  expect(seen).toEqual([]);

  await load(SHELF);
  await deliver();
  await act(async () => vi.advanceTimersByTime(61_000));
  seen.length = 0;
  await load(CARD_SCREEN);
  expect(seen).toEqual([]);

  await load(SHELF);
  await deliver({ stayOnPage: true });
  seen.length = 0;
  await load(CARD_SCREEN);
  expect(seen).toEqual([]);
});

it("gives a reload before the reveal hands over no fresh minute", async () => {
  await deliver();
  await act(async () => vi.advanceTimersByTime(40_000));
  await load(CARD_SCREEN);
  await act(async () => vi.advanceTimersByTime(25_000));
  seen.length = 0;
  await load(CARD_SCREEN);
  expect(seen).toEqual([]);
});

it("lands as before when the browser refuses the tab's storage", async () => {
  const blocked = vi.spyOn(window, "sessionStorage", "get").mockImplementation(() => {
    throw new DOMException("The operation is insecure.", "SecurityError");
  });
  const opened = vi.fn();
  await load(CARD_SCREEN);
  const rip = rips.begin(PACK, { walletName: "Seeker", session: SESSION });
  await act(async () => rip.deliver(REVEAL, opened));
  expect(opened).toHaveBeenCalledOnce();
  expect(seen.at(-1)?.stage).toBe("delivered");
  blocked.mockRestore();
});
