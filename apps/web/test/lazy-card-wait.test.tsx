// @vitest-environment happy-dom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, expect, it, vi } from "vitest";

vi.mock("../src/components/CardWait", () => ({
  CardWait: ({ atOnce }: { atOnce?: boolean }) => (
    <div className={`card-wait running${atOnce ? " at-once" : ""}`} />
  ),
}));

const { CardWait } = await import("../src/components/LazyCardWait");

afterEach(() => {
  vi.unstubAllGlobals();
  document.body.innerHTML = "";
});

const props = { card: null, actions: [] } as unknown as Parameters<typeof CardWait>[0];
const host = () => document.body.appendChild(document.createElement("div"));

it("covers the screen with a cover the arrival hand-off does not take for the wait, then shows the wait without a second fade", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const root = createRoot(host());
  act(() => root.render(<CardWait {...props} />));
  expect(document.querySelector(".card-wait.card-wait-cover")).not.toBeNull();
  expect(document.querySelector(".card-wait:not(.arrival):not(.card-wait-cover)")).toBeNull();
  await act(async () => {});
  expect(document.querySelector(".card-wait-cover")).toBeNull();
  expect(document.querySelector(".card-wait.at-once")).not.toBeNull();
  act(() => root.unmount());

  const again = createRoot(host());
  await act(async () => again.render(<CardWait {...props} />));
  expect(document.querySelector(".card-wait")?.classList.contains("at-once")).toBe(false);
  act(() => again.unmount());
});
