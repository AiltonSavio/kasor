// @vitest-environment happy-dom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { Rip3D, type Rip3DProps, type RipCard } from "@/components/rip3d/Rip3D";

const CARD: RipCard = { name: "Enel", imageUrl: "/slab.webp", details: [] };

const props = (over: Partial<Rip3DProps> = {}): Rip3DProps => ({
  price: 50,
  card: undefined,
  accent: "#ffab00",
  getSlabRect: () => undefined,
  onHandOver: () => {},
  onDone: () => {},
  ...over,
});

const reduce = (on: boolean) =>
  vi
    .spyOn(window, "matchMedia")
    .mockImplementation(
      (query: string) =>
        ({ matches: on && query === "(prefers-reduced-motion: reduce)" }) as unknown as MediaQueryList,
    );

let host: HTMLElement;
let root: Root;

beforeEach(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  vi.useFakeTimers();
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
});

afterEach(() => {
  act(() => root.unmount());
  host.remove();
  vi.useRealTimers();
  vi.restoreAllMocks();
});

const render = (p: Rip3DProps) => act(() => root.render(<Rip3D {...p} />));
const openButton = () =>
  [...host.querySelectorAll("button")].find((b) => b.textContent === "Open") as HTMLButtonElement | undefined;
const wait = (ms: number) => act(() => vi.advanceTimersByTime(ms));

describe("reduced motion: a still pack and a plain Open button", () => {
  it("draws no 3D scene, no tear prompt and no Skip, only the pack and Open", () => {
    reduce(true);
    const html = renderToStaticMarkup(<Rip3D {...props()} />);
    expect(html).toContain('data-mode="fade"');
    expect(html).not.toContain("<canvas");
    expect(html).not.toContain("Swipe");
    expect(html).not.toContain(">Skip<");
    expect(html).toContain(">Open<");
    expect(html).toContain("rip3d-flat");
  });

  it("cannot be opened while the pack is being paid for", () => {
    reduce(true);
    render(props({ stage: "paying", walletName: "Phantom" }));
    expect(openButton()?.disabled).toBe(true);
    expect(host.textContent).toContain("Approve in your wallet");
  });

  it("replaces the paying line with a focused, enabled Open button", () => {
    reduce(true);
    render(props({ stage: "paying", walletName: "Phantom" }));
    render(props({ stage: "confirming", walletName: "Phantom" }));
    expect(openButton()?.disabled).toBe(true);
    expect(host.querySelector(".rip3d-progress-label")?.textContent).toBe("Paying for your pack");
    render(props({ stage: "opening", walletName: "Phantom" }));
    expect(host.querySelector('[role="progressbar"]')).toBeNull();
    expect(openButton()?.disabled).toBe(false);
    expect(document.activeElement).toBe(openButton());
  });

  it("waits for the Player: the Card is ready, nothing happens until Open is pressed", () => {
    reduce(true);
    const onHandOver = vi.fn();
    const onDone = vi.fn();
    render(props({ stage: "delivered", card: CARD, onHandOver, onDone }));
    wait(2000);
    expect(onHandOver).not.toHaveBeenCalled();
    act(() => openButton()?.click());
    wait(400);
    expect(onHandOver).toHaveBeenCalledTimes(1);
    expect(onDone).toHaveBeenCalledTimes(1);
  });

  it("Open pressed before the Card is there opens it the moment it arrives", () => {
    reduce(true);
    const onHandOver = vi.fn();
    render(props({ stage: "opening", onHandOver }));
    expect(openButton()?.disabled).toBe(false);
    act(() => openButton()?.click());
    wait(5999);
    expect(host.querySelector(".rip3d-line")).toBeNull();
    wait(1);
    expect(host.querySelector(".rip3d-line")?.textContent).toBe("Your Card is on its way");
    expect(onHandOver).not.toHaveBeenCalled();
    render(props({ stage: "delivered", card: CARD, onHandOver }));
    wait(400);
    expect(onHandOver).toHaveBeenCalledTimes(1);
  });

  it("on a device without WebGL, times the quiet wait from payment confirmation", () => {
    reduce(false);
    render(props({ stage: "confirming", forceNoWebgl: true }));
    wait(6000);
    expect(host.querySelector(".rip3d-progress-label")?.textContent).toBe("Paying for your pack");
    render(props({ stage: "opening", forceNoWebgl: true }));
    wait(5999);
    expect(host.querySelector(".rip3d-line")).toBeNull();
    wait(1);
    expect(host.querySelector(".rip3d-line")?.textContent).toBe("Your Card is on its way");
  });

  it("a device without WebGL (motion allowed) still cross-fades to the Card by itself", () => {
    reduce(false);
    const onHandOver = vi.fn();
    render(props({ stage: "delivered", card: CARD, forceNoWebgl: true, onHandOver }));
    expect(openButton()).toBeUndefined();
    wait(400);
    expect(onHandOver).toHaveBeenCalledTimes(1);
  });
});

it.each([
  ["Epic", "epic"],
  ["Other", undefined],
] as const)("keeps the vault behind %s until the Card screen takes over", (value, tier) => {
  reduce(true);
  const onHandOver = vi.fn();
  render(props({ card: { ...CARD, details: [{ label: "Rarity", value, tier }] }, onHandOver }));
  expect(host.querySelector(".rip3d-backdrop.blurred")).toBeNull();
  act(() => openButton()?.click());
  expect(host.querySelector(".rip3d-backdrop.blurred.at-once .rip3d-door-frame.blurred img")).not.toBeNull();
  expect(host.querySelector(".rip3d-interior, .treasury")).toBeNull();
  expect(host.querySelector<HTMLElement>(".rip3d")?.style.getPropertyValue("--tier")).toBe("");
  expect(onHandOver).not.toHaveBeenCalled();
  wait(200);
  expect(onHandOver).toHaveBeenCalledOnce();
});

it("holds the vault through a static landing while the artwork is still loading", () => {
  reduce(false);
  const onHandOver = vi.fn();
  render(props({ stage: "delivered", landingReady: true, forceNoWebgl: true, onHandOver }));
  expect(host.querySelector(".rip3d-backdrop.blurred .rip3d-door-frame.blurred")).not.toBeNull();
  expect(host.querySelector(".rip3d-interior, .treasury")).toBeNull();
  expect(onHandOver).not.toHaveBeenCalled();
  wait(250);
  expect(onHandOver).toHaveBeenCalledOnce();
});
