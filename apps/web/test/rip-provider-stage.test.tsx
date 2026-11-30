// @vitest-environment happy-dom
// Ticket 57: the purchase tells the rip where it is (paying, opening, pricing, delivered), and the rip starts from the pack the
// Player pressed, which is hidden underneath while its copy travels and comes back if the purchase fails.
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { RipProvider, useRip } from "../src/components/RipProvider";
import type { Rip3DProps } from "../src/components/rip3d/Rip3D";
import type { Pack } from "../src/lib/packs";

const seen: Rip3DProps[] = [];
vi.mock("../src/components/rip3d/Rip3D", () => ({
  Rip3D: (p: Rip3DProps) => {
    seen.push(p);
    return <div className="rip3d" />;
  },
}));
vi.mock("../src/lib/useMarketPrices", () => ({ useMarketPrices: () => ({ prices: {}, stats: {} }) }));

const PACK = {
  code: "onepiece_25",
  name: "One Piece Pack",
  category: { label: "One Piece" },
  price: 25,
} as Pack;

let host: HTMLElement;
let root: Root;
let rips: ReturnType<typeof useRip>;
function Grab() {
  rips = useRip();
  return null;
}

beforeEach(async () => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  seen.length = 0;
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
});

it("passes the purchase's stage and the wallet to the rip", async () => {
  let rip!: ReturnType<typeof rips.begin>;
  await act(async () => {
    rip = rips.begin(PACK, { walletName: "Phantom" });
  });
  expect(seen.at(-1)).toMatchObject({ stage: "reserving", walletName: "Phantom" });
  await act(async () => rip.setStage("opening"));
  expect(seen.at(-1)?.stage).toBe("opening");
  await act(async () => rip.setStage("pricing"));
  expect(seen.at(-1)?.stage).toBe("pricing");
});

it("makes the page behind the rip inert until the hand-over, so Enter cannot press its Rip button", async () => {
  await act(async () =>
    root.render(
      <RipProvider>
        <Grab />
        <button type="button" id="behind">
          Rip
        </button>
      </RipProvider>,
    ),
  );
  const page = () => host.querySelector("#behind")?.closest("[inert]");
  expect(page()).toBeNull();
  await act(async () => {
    rips.begin(PACK, { walletName: "Demo wallet" });
  });
  expect(page()).not.toBeNull();
  await act(async () => seen.at(-1)?.onHandOver());
  expect(page()).toBeNull();
});

it("starts from the pressed pack, hides it while the rip is up, and shows it again when the purchase fails", async () => {
  const pressed = document.createElement("div");
  document.body.appendChild(pressed);
  pressed.getBoundingClientRect = () =>
    ({ left: 120, top: 180, width: 160, height: 266, right: 280, bottom: 446, x: 120, y: 180 }) as DOMRect;
  let rip!: ReturnType<typeof rips.begin>;
  await act(async () => {
    rip = rips.begin(PACK, { walletName: "Demo wallet", from: pressed });
  });
  expect(seen.at(-1)?.from).toEqual({ left: 120, top: 180, width: 160, height: 266 });
  expect(pressed.style.visibility).toBe("hidden");
  await act(async () => rip.fail());
  expect(pressed.style.visibility).toBe("");
  pressed.remove();
});
