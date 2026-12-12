// @vitest-environment happy-dom

import { act } from "react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { OpenLoan } from "../src/components/LoanLayout";
import { OwnedScreen } from "../src/components/OwnedScreen";
import { openLoanModel } from "../src/lib/loanModel/runner";
import { CARD, forfeitWorld, IDLE_ACTIONS, PLAYER, worldPorts } from "./fixtures/loan-worlds";
import { createRoot, type Root } from "./helpers/dataRoot";

const reveal = {
  packType: "pokemon_25",
  buyback: 51_000_000n,
  buybackEndsAt: undefined,
  card: {
    address: "So11111111111111111111111111111111111111112",
    name: "Glimmer Otter",
    imageUrl: "/slab-glimmer-otter.webp",
    insuredValue: 35,
    rarity: "Epic",
  },
};
const action = vi.fn();
let root: Root;
let host: HTMLDivElement;
beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal("fetch", async () => Response.json({ facts: [] }));
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  action.mockClear();
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
  vi.unstubAllGlobals();
});
it("keeps the delivered Card but stops offering money when its window closes", async () => {
  vi.useFakeTimers();
  try {
    await act(async () =>
      root.render(
        <OwnedScreen
          reveal={{ ...reveal, buybackEndsAt: new Date(Date.now() + 1000) }}
          justRipped
          canAct
          onBorrow={action}
          onSell={action}
          onKeep={action}
        />,
      ),
    );
    const button = (text: string) =>
      [...host.querySelectorAll("button")].find((b) => b.textContent?.startsWith(text));
    expect(button("Sell")?.disabled).toBe(false);
    await act(async () => vi.advanceTimersByTime(1001));
    expect(host.textContent).toContain("Window closed");
    expect(button("Sell")?.disabled).toBe(true);
    expect(button("Borrow")?.disabled).toBe(true);
    expect(button("Keep")?.disabled).toBe(false);
  } finally {
    vi.useRealTimers();
  }
});
it("offers keyboard inspection and zoom without activating a financial choice", async () => {
  await act(async () =>
    root.render(<OwnedScreen reveal={reveal} canAct onBorrow={action} onSell={action} />),
  );
  const zoom = host.querySelector<HTMLButtonElement>(
    'button[aria-haspopup="dialog"][aria-label*="Glimmer Otter"]',
  );
  expect(zoom?.getAttribute("aria-description")).toMatch(/arrow keys/i);
  zoom?.focus();
  const key = (key: string) =>
    zoom?.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true }));
  expect(key("ArrowRight")).toBe(false);
  expect(key("Escape")).toBe(false);
  expect(document.activeElement).toBe(zoom);
  expect(action).not.toHaveBeenCalled();
});

it.each([
  ["live", "Outstanding Loan"],
  ["phoenix-open", "Card Loan"],
])("puts repayment before the %s position", async (state, title) => {
  const now = Date.now();
  const world = forfeitWorld(state, now);
  if (!world) throw new Error("Missing Loan fixture");
  const { ports, clock } = worldPorts(world, now);
  const model = openLoanModel({ card: CARD, viewer: PLAYER }, ports);
  model.start();
  await clock.advance(0);
  model.stop();
  const screen = model.get();
  if (screen.kind !== "open") throw new Error(screen.kind);
  await act(async () => root.render(<OpenLoan screen={screen} actions={IDLE_ACTIONS} />));
  expect(host.querySelector("h1")?.textContent).toBe(title);
  expect(host.textContent).toMatch(/You owe.*\$30\.30.*Profit/s);
  expect(host.textContent).toContain("Sell Card to repay");
  if (state === "phoenix-open") expect(host.textContent).toContain("trade stays open on Phoenix");
});

it("keeps the Card name, price and sale without offering zoom for missing art", async () => {
  await act(async () =>
    root.render(
      <OwnedScreen
        reveal={{ ...reveal, card: { ...reveal.card, imageUrl: "", rarity: "Unknown" } }}
        canAct
        onSell={action}
      />,
    ),
  );
  expect(host.querySelector("h1")?.textContent).toBe("Glimmer Otter");
  expect(host.textContent).toContain("$51.00");
  expect(host.querySelector('[aria-label*="Show Glimmer Otter large"]')).toBeNull();
  act(() => [...host.querySelectorAll("button")].find((b) => b.textContent?.startsWith("Sell for"))?.click());
  expect(action).toHaveBeenCalledTimes(1);
});
