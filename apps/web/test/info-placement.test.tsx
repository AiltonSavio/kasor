// @vitest-environment happy-dom
import { act } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { Info } from "../src/components/Info";
import { createRoot, type Root } from "./helpers/dataRoot";

// QA P6: the popover opens with a scale(0.96) entrance. Its bounding box is measured while it is that small, so a 300 px
// popover measured as 288 px and its right edge landed on the screen's edge instead of 12 px inside it. Its layout size
// (offsetWidth) ignores the entrance.

let host: HTMLDivElement;
let root: Root;

beforeEach(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  Object.defineProperty(window, "innerWidth", { configurable: true, value: 390 });
  Object.defineProperty(window, "innerHeight", { configurable: true, value: 844 });
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
});

afterEach(() => {
  act(() => root.unmount());
  host.remove();
  vi.restoreAllMocks();
});

it("keeps the Deadline explanation clear of inline Loan actions", async () => {
  await act(async () =>
    root.render(
      <main>
        <Info label="the Deadline">Loan terms</Info>
        <div className="action-bar">
          <button type="button">Repay</button>
        </div>
      </main>,
    ),
  );
  const trigger = host.querySelector<HTMLButtonElement>(".info-btn");
  const actions = host.querySelector<HTMLElement>(".action-bar");
  if (!trigger || !actions) throw new Error("Missing Loan controls");
  trigger.getBoundingClientRect = () => new DOMRect(300, 300, 24, 24);
  actions.getBoundingClientRect = () => new DOMRect(12, 360, 366, 90);
  vi.spyOn(HTMLElement.prototype, "offsetWidth", "get").mockReturnValue(300);
  vi.spyOn(HTMLElement.prototype, "offsetHeight", "get").mockReturnValue(120);
  await act(async () => trigger.click());
  const panel = host.querySelector<HTMLElement>(".info-pop");
  if (!panel) throw new Error("Missing Deadline popover");
  const bottom = Number.parseFloat(panel.style.top) + panel.offsetHeight;
  expect(bottom).toBeLessThanOrEqual(actions.getBoundingClientRect().top);
});

describe("the info popover at the screen's right edge", () => {
  it("stays 12 px inside the edge even while its entrance has it drawn smaller", async () => {
    vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(function (this: HTMLElement) {
      const popover = this.classList.contains("info-pop");
      const w = popover ? 288 : 24;
      const left = popover ? 0 : 322;
      return {
        left,
        right: left + w,
        width: w,
        top: 573,
        bottom: popover ? 693 : 597,
        height: popover ? 115 : 24,
        x: left,
        y: 573,
        toJSON() {},
      };
    });
    Object.defineProperty(HTMLElement.prototype, "offsetWidth", { configurable: true, get: () => 300 });
    Object.defineProperty(HTMLElement.prototype, "offsetHeight", { configurable: true, get: () => 120 });

    await act(async () => root.render(<Info label="the figures">Facts</Info>));
    await act(async () => (host.querySelector(".info-btn") as HTMLElement).click());
    const pop = host.querySelector<HTMLElement>(".info-pop");
    expect(Number.parseFloat(pop?.style.left ?? "NaN")).toBe(78);
  });
});
