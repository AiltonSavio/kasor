// @vitest-environment happy-dom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeAll, beforeEach, expect, it, vi } from "vitest";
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

// The rip's layer loads when a rip starts; the screens that start one carry it, as this does.
beforeAll(() => import("../src/components/RipOverlay"));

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
  await act(async () => rip.setStage("opening"));
  expect(seen.at(-1)).toMatchObject({ stage: "opening", walletName: "Phantom" });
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
  let rip!: ReturnType<typeof rips.begin>;
  await act(async () => {
    rip = rips.begin(PACK, { walletName: "Demo wallet" });
  });
  // While paying, the payment dialog is modal itself.
  expect(page()).toBeNull();
  await act(async () => rip.setStage("opening"));
  expect(page()).not.toBeNull();
  await act(async () => seen.at(-1)?.onHandOver());
  expect(page()).toBeNull();
});

it("starts from the pressed pack where it stands once paid, hides it while the rip is up, and shows it again when the purchase fails", async () => {
  const pressed = document.createElement("div");
  document.body.appendChild(pressed);
  pressed.getBoundingClientRect = () =>
    ({ left: 120, top: 180, width: 160, height: 266, right: 280, bottom: 446, x: 120, y: 180 }) as DOMRect;
  let rip!: ReturnType<typeof rips.begin>;
  await act(async () => {
    rip = rips.begin(PACK, { walletName: "Demo wallet", from: pressed });
  });
  expect(pressed.style.visibility).toBe("");
  pressed.getBoundingClientRect = () =>
    ({ left: 120, top: 150, width: 160, height: 266, right: 280, bottom: 416, x: 120, y: 150 }) as DOMRect;
  await act(async () => rip.setStage("opening"));
  expect(seen.at(-1)?.from).toEqual({ left: 120, top: 150, width: 160, height: 266 });
  expect(pressed.style.visibility).toBe("hidden");
  await act(async () => rip.fail());
  expect(pressed.style.visibility).toBe("");
  pressed.remove();
});

const paying = () => document.querySelector<HTMLDialogElement>('dialog[aria-label="Paying for your pack"]');

it("pays behind the payment dialog and opens the scene only once the payment is confirmed", async () => {
  let rip!: ReturnType<typeof rips.begin>;
  await act(async () => {
    rip = rips.begin(PACK, { walletName: "Phantom" });
  });
  expect(seen).toEqual([]);
  expect(paying()?.textContent).toContain("Getting your pack ready");
  await act(async () => rip.setStage("paying"));
  expect(paying()?.textContent).toContain("Approve in your wallet");
  await act(async () => rip.setStage("confirming"));
  expect(paying()?.textContent).toContain("Confirming your payment");
  expect(seen).toEqual([]);
  await act(async () => rip.setStage("opening"));
  expect(seen.at(-1)).toMatchObject({ stage: "opening", walletName: "Phantom" });
  expect(paying()?.open).toBe(false);
});

it("never shows the scene for a payment that fails, and closes the dialog", async () => {
  let rip!: ReturnType<typeof rips.begin>;
  await act(async () => {
    rip = rips.begin(PACK, { walletName: "Demo wallet" });
  });
  await act(async () => rip.setStage("paying"));
  await act(async () => rip.fail());
  expect(seen).toEqual([]);
  expect(paying()?.open).toBe(false);
});

it("keeps a payment's failure in its dialog until the Player closes it, and drops a failure the scene is past", async () => {
  let rip!: ReturnType<typeof rips.begin>;
  await act(async () => {
    rip = rips.begin(PACK, { walletName: "Demo wallet" });
  });
  await act(async () => rip.fail("Your balance is too low."));
  expect(paying()?.textContent).toContain("Your balance is too low.");
  const back = [...host.querySelectorAll("dialog button")].find((b) => b.textContent === "Back");
  await act(async () => (back as HTMLButtonElement).click());
  expect(paying()?.open).toBe(false);
  expect(seen).toEqual([]);

  await act(async () => {
    rip = rips.begin(PACK, { walletName: "Demo wallet" });
  });
  await act(async () => rip.setStage("opening"));
  await act(async () => rip.fail("The pack could not be opened."));
  expect(host.querySelector(".rip3d")).toBeNull();
  expect(paying()?.open).toBe(false);
});
