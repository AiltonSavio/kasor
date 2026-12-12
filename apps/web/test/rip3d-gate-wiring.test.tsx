// @vitest-environment happy-dom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { loadTexture } from "../src/components/rip3d/entry";
import { Rip3D, type Rip3DProps } from "../src/components/rip3d/Rip3D";

const calls: { tearable: boolean[] } = { tearable: [] };

vi.mock("../src/components/rip3d/entry", () => {
  class RipScene {
    warmMs = 0;
    elapsedAfterTear = 0;
    exposure = { white: 0, x: 0, y: 0, inner: 0, outer: 0, tint: "255,255,255" };
    packPose = { y: 0, rotY: 0 };
    profile = { renderMs: 0 };
    async warmUp() {}
    resize() {}
    update() {}
    setTearable(on: boolean) {
      calls.tearable.push(on);
    }
    wake() {}
    tearLineOnScreen() {
      return { left: 0.2, right: 0.8, y: 0.3 };
    }
    press() {}
    liftFinger() {}
    swipeBegin() {}
    swipeMove() {}
    swipeEnd() {}
    ripForPlayer() {}
    skip() {}
    setBackdropFade() {}
    setCard() {}
    dispose() {}
  }
  return {
    RipScene,
    createRenderer: () => ({ setPixelRatio() {}, setSize() {}, dispose() {}, forceContextLoss() {} }),
    loadTexture: vi.fn(async () => ({ texture: {}, width: 600, height: 1000 })),
  };
});
vi.mock("../src/lib/packFace", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../src/lib/packFace")>()),
  packFaceUrl: async () => "/packs/pack-25.webp",
}));

let host: HTMLElement;
let root: Root;

beforeEach(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  calls.tearable = [];
  vi.spyOn(window, "matchMedia").mockImplementation(() => ({ matches: false }) as unknown as MediaQueryList);
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
});

afterEach(() => {
  act(() => root.unmount());
  host.remove();
  vi.restoreAllMocks();
});

const props = (over: Partial<Rip3DProps>): Rip3DProps => ({
  price: 25,
  card: undefined,
  accent: "#5fae84",
  getSlabRect: () => undefined,
  onHandOver: () => {},
  onDone: () => {},
  ...over,
});
const render = (p: Rip3DProps) => act(async () => root.render(<Rip3D {...p} />));
const skip = () => host.querySelector<HTMLButtonElement>(".rip3d-skip");

describe("the rip screen and its scene's payment gate", () => {
  it("keeps the pack closed while paying and confirming, and opens it once the payment is confirmed", async () => {
    await render(props({ stage: "paying", walletName: "Phantom" }));
    await act(async () => {
      await vi.waitFor(() => expect(calls.tearable.length).toBeGreaterThan(0));
    });
    expect(calls.tearable.at(-1)).toBe(false);
    await render(props({ stage: "confirming", walletName: "Phantom" }));
    expect(calls.tearable.at(-1)).toBe(false);
    await render(props({ stage: "opening", walletName: "Phantom" }));
    await vi.waitFor(() => expect(calls.tearable.at(-1)).toBe(true));
  });

  it("disables Skip until the pack can be torn", async () => {
    await render(props({ stage: "paying" }));
    expect(skip()?.disabled).toBe(true);
    await render(props({ stage: "confirming" }));
    expect(skip()?.disabled).toBe(true);
    await render(props({ stage: "opening" }));
    expect(skip()?.disabled).toBe(false);
  });

  it("honours Skip during a cold study load and waits for the delivered Card", async () => {
    const onHandOver = vi.fn();
    const opening = props({ stage: "opening", study: "current", onHandOver });
    vi.mocked(loadTexture)
      .mockClear()
      .mockImplementationOnce(() => new Promise(() => {}));
    await render(opening);
    await vi.waitFor(() => expect(loadTexture).toHaveBeenCalledOnce());
    act(() => skip()?.click());
    expect(host.querySelector(".rip3d canvas")).toBeNull();
    expect(onHandOver).not.toHaveBeenCalled();
    await render({
      ...opening,
      stage: "delivered",
      card: { name: "Otter", imageUrl: "/otter.webp", details: [] },
    });
    await act(async () => {
      await vi.waitFor(() => expect(onHandOver).toHaveBeenCalledTimes(1));
    });
  });

  it("takes the focus when it opens, so Enter and Space reach the rip and not the page behind", async () => {
    await render(props({ stage: "paying" }));
    expect(document.activeElement).toBe(host.querySelector(".rip3d"));
  });

  it("hides the progress line from assistive technology when there is no progress to show", async () => {
    await render(props({}));
    expect(host.querySelector('[role="progressbar"]')).toBeNull();
    await render(props({ stage: "paying" }));
    expect(host.querySelector('[role="progressbar"]')?.getAttribute("aria-label")).toBe("Pack progress");
  });
});

describe("the move from the carousel", () => {
  it("draws no reflection until the pack has arrived, and brings the words and buttons up with the stage", async () => {
    const started: { el: Element; finish: () => void }[] = [];
    const animate = vi.fn(function (this: Element) {
      const animation = { onfinish: null as null | (() => void), cancel() {} };
      started.push({ el: this, finish: () => animation.onfinish?.() });
      return animation;
    });
    Object.defineProperty(HTMLElement.prototype, "animate", { value: animate, configurable: true });
    try {
      await render(props({ stage: "paying", from: { left: 120, top: 180, width: 160, height: 266 } }));
      expect(host.querySelector(".rip3d-reflection")).toBeNull();
      const faded = started.map((s) => (s.el as HTMLElement).className);
      expect(faded).toContain("rip3d-backdrop");
      expect(faded).toContain("rip3d-chrome");
      const move = started.find((s) => (s.el as HTMLElement).className === "rip3d-flat-move");
      await act(async () => move?.finish());
      expect(host.querySelector(".rip3d-reflection")).not.toBeNull();
    } finally {
      Reflect.deleteProperty(HTMLElement.prototype, "animate");
    }
  });
});
