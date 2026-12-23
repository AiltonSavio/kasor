// @vitest-environment happy-dom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { battleFixture } from "@/app/dev/games/battleFixture";
import { RoomPanel } from "@/components/tokens/RoomLobby";
import { withData } from "./helpers/dataRoot";

vi.mock("@/components/SiteHeader", () => ({ SiteHeader: () => null }));
// Without motion both Packs are open at once. The 3D Packs are in `room-opening.test.tsx`.
vi.stubGlobal("matchMedia", () => ({ matches: true, addEventListener() {}, removeEventListener() {} }));
let root: Root;
let host: HTMLElement;
beforeEach(() => {
  vi.useFakeTimers();
  host = document.body.appendChild(document.createElement("div"));
  root = createRoot(host);
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
  vi.useRealTimers();
});
function show(state: string) {
  const fixture = battleFixture(state);
  if (!fixture) throw new Error(state);
  act(() => root.render(withData(<RoomPanel {...fixture} />)));
  return () => host.textContent ?? "";
}

it.each([
  ["win", "Both Cards"],
  ["loss", "Wil1…1111 wonBoth Cards"],
  ["tie", "Each keeps their own"],
])("a Player who is watching sees both Cards first, then how the %s ended", (state, ending) => {
  expect(show("packs-bought")()).toContain("Opening them together");
  const text = show(state);
  expect(text()).toContain("Buyback Price");
  expect(text()).not.toContain(ending);
  act(() => vi.advanceTimersByTime(3700));
  expect(text()).not.toContain(ending);
  act(() => vi.advanceTimersByTime(200));
  expect(text()).toContain(ending);
  expect(host.querySelector(".face-off")).toBeNull();
});
it("a refresh of the room while both Cards are out does not start the reveal over", () => {
  show("packs-bought");
  show("win");
  act(() => vi.advanceTimersByTime(3000));
  const text = show("win");
  act(() => vi.advanceTimersByTime(900));
  expect(text()).toContain("Both Cards");
});
it("does not name the winner before the reveal when a Card's picture is late", () => {
  show("packs-bought");
  const fixture = battleFixture("win");
  if (!fixture?.result.play) throw new Error("win");
  fixture.result.play.packs[1].card = undefined;
  act(() => root.render(withData(<RoomPanel {...fixture} />)));
  act(() => vi.advanceTimersByTime(14_000));
  expect(host.textContent).toContain("Buyback Price");
  expect(host.textContent).not.toMatch(/Both Cards|\$31|\$22/);
  act(() => vi.advanceTimersByTime(1000));
  expect(host.textContent).toContain("Both Cards");
});
it("shows the signed Buyback Prices that decide the Battle, never what the Cards are insured for", () => {
  show("packs-bought");
  const fixture = battleFixture("win");
  if (!fixture?.result.play) throw new Error("win");
  for (const pack of fixture.result.play.packs) if (pack.card) pack.card.cents = 9_900;
  act(() => root.render(withData(<RoomPanel {...fixture} />)));
  const values = [...host.querySelectorAll(".face-value")].map((value) => value.textContent);
  expect(values).toEqual(["$31", "$22"]);
  act(() => vi.advanceTimersByTime(4000));
  expect(host.textContent).toContain("Both Cards");
  expect(host.textContent).not.toContain("$99");
});
it("a Player who comes back after the end gets it at once", () => {
  expect(show("win")()).toContain("You won");
});
it("goes straight to the end when a value never came", () => {
  show("packs-bought");
  expect(show("none")()).toContain("No Battle");
});
