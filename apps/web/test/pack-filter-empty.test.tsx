// @vitest-environment happy-dom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, expect, it, vi } from "vitest";
import { PackFilterEmpty } from "@/components/PackFilterEmpty";
import type { FilterChoice } from "@/lib/packFilter";
import { candidates, parseMachines } from "@/lib/packs";
import machines from "./fixtures/machines-devnet-2026-11-22.json";

const catalogue = candidates(parseMachines(machines));
let unmount = () => {};
afterEach(() => {
  unmount();
  vi.unstubAllGlobals();
});

/** What a screen reader says for an element: its text without the parts hidden from it. */
function heard(element: Element): string {
  const copy = element.cloneNode(true) as Element;
  for (const hidden of copy.querySelectorAll("[aria-hidden=true]")) hidden.remove();
  return (copy.textContent ?? "").replace(/\s+/g, " ").trim();
}

/** Ana's filter shows no Pack: the screen under the chips, and the filters she picked from it. */
function emptyFilter(chip: string, price?: number) {
  return emptyFilterOf(catalogue, chip, price);
}

function emptyFilterOf(packs: typeof catalogue, chip: string, price?: number) {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const picked: Omit<FilterChoice, "pack">[] = [];
  const host = document.createElement("div");
  const root = createRoot(host);
  act(() =>
    root.render(
      <PackFilterEmpty
        catalogue={packs}
        chip={chip}
        price={price}
        onFilter={({ chip, price }) => picked.push({ chip, price })}
      />,
    ),
  );
  unmount = () => act(() => root.unmount());
  const buttons = [...host.querySelectorAll("button, a")];
  const press = (words: string) =>
    act(() => {
      const target = buttons.find((b) => heard(b) === words);
      if (!target) throw new Error(`No "${words}" among ${buttons.map((b) => b.textContent).join(" | ")}`);
      (target as HTMLElement).click();
    });
  return { host, picked, press, labels: buttons.map(heard) };
}

it("Riftbound at $2,500: names what is missing and offers Riftbound at $1,000, Pokémon at $2,500 and every Pack", () => {
  const screen = emptyFilter("riftbound", 2500);
  expect(screen.host.querySelector("h2")?.textContent).toBe("No Riftbound Packs at $2,500");
  expect(screen.labels).toEqual(["Riftbound $1,000", "Pokémon $2,500", "See all Packs"]);
  screen.press("Riftbound $1,000");
  screen.press("Pokémon $2,500");
  screen.press("See all Packs");
  expect(screen.picked).toEqual([
    { chip: "riftbound", price: 1000 },
    { chip: "pokemon", price: 2500 },
    { chip: "all", price: undefined },
  ]);
});

it("a franchise gone from the catalogue offers only every Pack", () => {
  const screen = emptyFilter("mixed");
  expect(screen.host.querySelector("h2")?.textContent).toBe("No Mixed Packs right now");
  expect(screen.labels).toEqual(["See all Packs"]);
});

it("a franchise the table does not know keeps its own name in the heading", () => {
  const widget = { ...catalogue[0], code: "widgets_50", price: 50 };
  const named = { ...widget, category: { id: "widgets", label: "Widgets", order: 99, chip: "widgets" } };
  const screen = emptyFilterOf([...catalogue, named], "widgets", 2500);
  expect(screen.host.querySelector("h2")?.textContent).toBe("No Widgets Packs at $2,500");
});
