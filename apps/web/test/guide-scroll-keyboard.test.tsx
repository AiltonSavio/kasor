// @vitest-environment happy-dom
// A guide step taller than the screen scrolls between the head row and Next (a small phone, large text). A scrolling area
// nothing inside can be focused in is out of reach of a keyboard: axe's scrollable-region-focusable on step 5 at 360x640
// (ui-baseline, 2026-11-29). The body takes focus itself, only while it scrolls, between the X and Next.
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("../src/lib/chain", () => ({ readLimits: () => new Promise(() => {}) }));
const { GuideStory } = await import("../src/components/GuideProvider");

let host: HTMLElement;
let root: Root;
/** How tall the step's content is; the body itself is always 300 px. */
let content = 300;

/** Stands in for layout, which this environment does not do: the body's content height and its own height. */
function measureAs(el: HTMLElement) {
  Object.defineProperty(el, "scrollHeight", { configurable: true, get: () => content });
  Object.defineProperty(el, "clientHeight", { configurable: true, get: () => 300 });
}
const createElement = document.createElement.bind(document);

beforeEach(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  HTMLDialogElement.prototype.showModal ??= function (this: HTMLDialogElement) {
    this.setAttribute("open", "");
  };
  // every div is measured as the body would be; only the body's measure is read
  vi.spyOn(document, "createElement").mockImplementation(((tag: string, options?: ElementCreationOptions) => {
    const el = createElement(tag, options);
    if (tag === "div") measureAs(el);
    return el;
  }) as typeof document.createElement);
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
});

afterEach(() => {
  act(() => root.unmount());
  host.remove();
  vi.restoreAllMocks();
});

const open = (step: number) =>
  act(async () => root.render(<GuideStory purchase={false} startAt={step - 1} onEnd={() => {}} />));
const body = () => host.querySelector(".story-body") as HTMLElement;
/** What Tab reaches inside the guide, in order. */
const tabStops = () =>
  [...host.querySelectorAll<HTMLElement>('dialog button, dialog a[href], dialog [tabindex="0"]')].map(
    (el) => el.getAttribute("aria-label") ?? el.textContent?.trim() ?? "",
  );

describe("a guide step taller than the screen can be scrolled from the keyboard", () => {
  it("the scrolling body takes focus and says which step it is", async () => {
    content = 420;
    await open(5);
    expect(body().getAttribute("tabindex")).toBe("0");
    expect(body().getAttribute("role")).toBe("group");
    expect(body().getAttribute("aria-label")).toMatch(/^Step 5 of 6: \S/);
  });

  it("it comes after the X and before Back and Next, where it stands on the screen", async () => {
    content = 420;
    await open(5);
    expect(tabStops()).toEqual(["Close", expect.stringMatching(/^Step 5 of 6/), "Back", "Next"]);
  });

  it("a step that fits adds no stop: the body is not focusable and carries no name", async () => {
    content = 300;
    await open(5);
    expect(body().hasAttribute("tabindex")).toBe(false);
    expect(body().hasAttribute("role")).toBe(false);
    expect(body().hasAttribute("aria-label")).toBe(false);
    expect(tabStops()).toEqual(["Close", "Back", "Next"]);
  });

  it("it follows the step: Next to a step that fits takes the stop away again", async () => {
    content = 420;
    await open(5);
    expect(body().getAttribute("tabindex")).toBe("0");
    content = 300;
    await act(async () => (host.querySelector(".story-next") as HTMLElement).click());
    expect(host.textContent).toContain("Step 6 of 6");
    expect(body().hasAttribute("tabindex")).toBe(false);
  });

  it("a sideways swipe that starts on the scrolling body still turns the step", async () => {
    content = 420;
    await open(5);
    const touch = (type: string, x: number) => {
      const event = new Event(type, { bubbles: true, cancelable: true });
      const point = [{ clientX: x, clientY: 300 }];
      Object.assign(event, { touches: type === "touchend" ? [] : point, changedTouches: point });
      body().dispatchEvent(event);
    };
    await act(async () => {
      touch("touchstart", 300);
      touch("touchend", 60);
    });
    expect(host.textContent).toContain("Step 6 of 6");
  });
});
