// @vitest-environment happy-dom
import { act } from "react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { PackDetailScreen } from "../src/components/PackDetailScreen";
import { openPackFromHome } from "../src/lib/homeReturn";
import { candidates, parseMachines } from "../src/lib/packs";
import machines from "./fixtures/pack-core-machines-devnet.json";
import { createRoot, type Root } from "./helpers/dataRoot";

const pack = candidates(parseMachines(machines))[0];
if (!pack) throw new Error("fixture");
const rip = { label: "Rip", disabled: false, onRip: () => {} };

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

const pressBack = () => {
  const arrow = host.querySelector<HTMLAnchorElement>("a.back-arrow");
  const press = new MouseEvent("click", { bubbles: true, cancelable: true, button: 0 });
  act(() => void arrow?.dispatchEvent(press));
  return press.defaultPrevented;
};

it("goes back to the home the Player left, chip and all, when the pack was opened from it", async () => {
  const back = vi.spyOn(window.history, "back").mockImplementation(() => undefined);
  openPackFromHome(pack.code);
  await act(async () =>
    root.render(<PackDetailScreen code={pack.code} pack={pack} loading={false} rip={rip} />),
  );
  expect(pressBack()).toBe(true);
  expect(back).toHaveBeenCalledTimes(1);
});

it("is a plain link to the packs when the pack was reached another way", async () => {
  const back = vi.spyOn(window.history, "back").mockImplementation(() => undefined);
  openPackFromHome("another_pack");
  await act(async () =>
    root.render(<PackDetailScreen code={pack.code} pack={pack} loading={false} rip={rip} />),
  );
  pressBack();
  expect(back).not.toHaveBeenCalled();
  expect(host.querySelector("a.back-arrow")?.getAttribute("href")).toBe("/");
});

it("explains one pull and separates missing stock from a reported zero without changing odds", async () => {
  const machine = machines.machines.find((m) => m.code === "onepiece_250");
  const [partial] = parseMachines({ machines: [{ ...machine, stock: { common: 519, rare: 0, epic: 9 } }] });
  if (!partial) throw new Error("fixture");
  await act(async () => root.render(<PackDetailScreen pack={partial} loading={false} rip={rip} />));
  const panel = host.querySelector('[role="tabpanel"]');
  expect(panel?.textContent).toContain("$250 buys one card");
  expect(panel?.textContent).toContain("Buyback Price is 90% of its insured value");
  expect([...host.querySelectorAll(".odds-tile")].map((tile) => tile.textContent)).toEqual([
    "Common75%$150 to $250519 in stock",
    "Uncommon20%$250 to $400Stock unknown",
    "Rare4%$400 to $2,0000 in stock",
    "Epic1%$2,000 to $50,0009 in stock",
  ]);
});
