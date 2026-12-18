// @vitest-environment happy-dom
import { act } from "react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { PackTabs } from "../src/components/PackTabs";
import { parseMachines } from "../src/lib/packs";
import machines from "./fixtures/pack-core-machines-devnet.json";
import { createRoot, type Root } from "./helpers/dataRoot";

let host: HTMLElement;
let root: Root;
beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal("fetch", async () => Response.json({ items: [], questions: [] }));
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

it("keeps both tabs and leads each tier with its value range, the odds beneath, with the buyback explanation behind the info button", async () => {
  const machine = machines.machines.find((m) => m.code === "onepiece_250");
  const [partial] = parseMachines({ machines: [{ ...machine, stock: { common: 519, rare: 0, epic: 9 } }] });
  if (!partial) throw new Error("fixture");
  await act(async () => root.render(<PackTabs pack={partial} />));
  const panel = host.querySelector('[role="tabpanel"]');
  expect([...host.querySelectorAll('[role="tab"]')].map((tab) => tab.textContent)).toEqual([
    "What's inside",
    "Latest pulls",
  ]);
  const line = panel?.querySelector(".inside-line")?.cloneNode(true) as HTMLElement;
  line.querySelector("[hidden]")?.remove();
  expect(line.textContent).toBe("Odds and value");
  expect(panel?.textContent).not.toMatch(/stock/i);
  expect(panel?.querySelector("[popover]")?.hasAttribute("hidden")).toBe(true);
  const info = panel?.querySelector<HTMLButtonElement>('[aria-label="More about odds and value"]');
  await act(async () => info?.click());
  expect(panel?.querySelector("[popover]")?.hasAttribute("hidden")).toBe(false);
  expect(panel?.textContent).toContain("One card per pack");
  expect(panel?.textContent).toContain("Buyback Price is 90% of its insured value");
  const tiers = [...host.querySelectorAll(".odds-tile")].map((tile) =>
    [...tile.children].map((field) => field.textContent),
  );
  expect(tiers).toEqual([
    ["Common", "$150 to $250", "75% of Packs"],
    ["Uncommon", "$250 to $400", "20% of Packs"],
    ["Rare", "$400 to $2,000", "4% of Packs"],
    ["Epic", "$2,000 to $50,000", "1% of Packs"],
  ]);
  expect([...host.querySelectorAll(".odds-tile")].map((tile) => tile.children[1].className)).toEqual(
    Array(4).fill("odds-value"),
  );
  expect(host.textContent).not.toMatch(/top pull/i);
});
