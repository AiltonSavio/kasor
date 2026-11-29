// @vitest-environment happy-dom
// The rip blink (Ailton's Seeker, 2026-11-29), with the real provider, the real link listener and the real transition code
// mounted in a page: while a rip is on screen, nothing that changes the page starts a View Transition.
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { type RipController, RipProvider, useRip } from "../src/components/RipProvider";
import { RouteTransition } from "../src/components/RouteTransition";
import type { Reveal } from "../src/lib/flow";
import type { Pack } from "../src/lib/packs";
import { runPageTransition } from "../src/lib/pageTransition";

// the 3D scene needs WebGL; its place in the page is what matters here
vi.mock("../src/components/rip3d/Rip3D", () => ({ Rip3D: () => <div className="rip3d" /> }));
vi.mock("../src/lib/useMarketPrices", () => ({ useMarketPrices: () => ({ prices: {}, stats: {} }) }));
vi.mock("../src/lib/ripDetails", async (original) => ({
  ...(await original<typeof import("../src/lib/ripDetails")>()),
  fetchRipFacts: async () => [],
}));
vi.mock("next/navigation", () => ({ usePathname: () => "/" }));

const PACK = {
  code: "onepiece_25",
  name: "One Piece Pack",
  category: { label: "One Piece" },
  price: 25,
} as Pack;
const REVEAL: Reveal = {
  packType: "onepiece_25",
  buyback: 21_000_000n,
  buybackEndsAt: undefined,
  card: {
    address: "5NDZESiK3cD44EzRd9sG5o4s1JZoDbfbDFSvjkLWNXWj",
    name: "Enel",
    imageUrl: "",
    insuredValue: 25,
    rarity: "Common",
  },
};

let host: HTMLElement;
let root: Root;
let rips: ReturnType<typeof useRip>;
let started: number;

function Grab() {
  rips = useRip();
  return null;
}

/** A plain tap on the page's link to a Card's screen. The page itself does not leave: the router is not part of this. */
function tapCardLink() {
  const link = host.querySelector("a") as HTMLAnchorElement;
  link.addEventListener("click", (e) => e.preventDefault(), { once: true });
  link.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true, button: 0 }));
}

beforeEach(async () => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  (window as unknown as { happyDOM: { setURL: (url: string) => void } }).happyDOM.setURL("https://app.test/");
  started = 0;
  (document as unknown as { startViewTransition: unknown }).startViewTransition = (
    update: () => Promise<void>,
  ) => {
    started++;
    void update();
    return { ready: Promise.resolve(), finished: Promise.resolve(), updateCallbackDone: Promise.resolve() };
  };
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
  await act(async () =>
    root.render(
      <RipProvider>
        <RouteTransition />
        <Grab />
        <a href="/cards/5NDZESiK3cD44EzRd9sG5o4s1JZoDbfbDFSvjkLWNXWj">the Card</a>
      </RipProvider>,
    ),
  );
});

afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
});

describe("page changes around a rip", () => {
  it("with no rip, a tap on a link to a Card's screen is a View Transition", () => {
    tapCardLink();
    expect(started).toBe(1);
  });

  it("while the rip is on screen, the same tap starts none", async () => {
    await act(async () => void rips.begin(PACK));
    expect(document.querySelector(".rip3d")).not.toBeNull();
    tapCardLink();
    expect(started).toBe(0);
  });

  it("the Card arriving moves to its screen with no View Transition, even when the move asks for one", async () => {
    let rip: RipController | undefined;
    await act(async () => {
      rip = rips.begin(PACK);
    });
    const go = vi.fn();
    await act(async () => rip?.deliver(REVEAL, () => runPageTransition(go)));
    expect(go).toHaveBeenCalledTimes(1);
    expect(started).toBe(0);
    expect(document.documentElement.dataset.vt).toBeUndefined();
  });

  it("once the rip is gone, page changes are View Transitions again", async () => {
    let rip: RipController | undefined;
    await act(async () => {
      rip = rips.begin(PACK);
    });
    await act(async () => rip?.fail());
    expect(document.querySelector(".rip3d")).toBeNull();
    tapCardLink();
    expect(started).toBe(1);
  });

  it("the rip covers the page in the very step that puts it on screen: a tap that lands then starts no transition", async () => {
    // outside React's test batching, as in the app: effects that wait for a paint run in a later task than the one that
    // draws the rip, and a tap in between would have started a transition
    (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = false;
    const tapped = new Promise<number>((resolve) => {
      const drawn = new MutationObserver(() => {
        if (!document.querySelector(".rip3d")) return;
        drawn.disconnect();
        tapCardLink();
        resolve(started);
      });
      drawn.observe(host, { childList: true, subtree: true });
    });
    rips.begin(PACK);
    expect(await tapped).toBe(0);
    (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  });
});
