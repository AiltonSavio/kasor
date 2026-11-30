// @vitest-environment happy-dom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { Info } from "../src/components/Info";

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

describe("the info popover at the screen's right edge", () => {
  it("stays 12 px inside the edge even while its entrance has it drawn smaller", async () => {
    vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(function (this: HTMLElement) {
      const popover = this.classList.contains("info-pop");
      const w = popover ? 288 : 24; // the popover is 300 wide, drawn at 0.96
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
    // button at 322; the popover's left is placed so that 322 + left = 390 - 12 - 300 = 78
    expect(322 + Number.parseFloat(pop?.style.left ?? "NaN")).toBe(78);
  });
});
