// @vitest-environment happy-dom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { loadTexture } from "../src/components/rip3d/entry";
import { Rip3D, type Rip3DProps } from "../src/components/rip3d/Rip3D";
import { ART_WAIT_MS, BURST_MS, HOLD_AT_MS } from "../src/lib/rip3d/timeline";

const endSwipe = vi.fn();
const openPack = vi.fn();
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
    swipeEnd = endSwipe;
    cancelSwipe() {}
    ripForPlayer = openPack;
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
  packFaceUrl: async () => "/packs/token/mixed-25.webp",
}));

let host: HTMLElement;
let root: Root;

beforeEach(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  calls.tearable = [];
  endSwipe.mockClear();
  openPack.mockClear();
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

async function readyPointer() {
  await render(props({ stage: "opening" }));
  await vi.waitFor(() => expect(calls.tearable.at(-1)).toBe(true));
  const el = host.querySelector(".rip3d")!;
  return (type: string, x: number, pointerId = 1) =>
    el.dispatchEvent(new PointerEvent(type, { clientX: x, pointerId, button: 0 }));
}

it("uses the releasing pointer's final position even without a move event", async () => {
  const send = await readyPointer();
  send("pointerdown", 100);
  send("pointerup", 100, 2);
  send("pointerup", 350);
  expect(endSwipe).toHaveBeenCalledOnce();
  expect(openPack).not.toHaveBeenCalled();
});

it.each(["pointercancel", "lostpointercapture", "resize"])(
  "releases contact on %s and accepts a fresh tap once",
  async (event) => {
    const send = await readyPointer();
    send("pointerdown", 100);
    send("pointermove", 200);
    if (event === "resize") window.dispatchEvent(new Event(event));
    else send(event, 200);
    send("pointerup", 350);
    expect(endSwipe).not.toHaveBeenCalled();
    expect(openPack).not.toHaveBeenCalled();
    send("pointerdown", 100);
    send("pointerup", 100);
    send("pointerup", 100);
    expect(openPack).toHaveBeenCalledOnce();
  },
);

it("remembers Skip on a cold solo opening, then releases the real page once without waiting for a texture", async () => {
  const onHandOver = vi.fn();
  const onDone = vi.fn();
  const opening = props({ stage: "opening", onHandOver, onDone });
  vi.mocked(loadTexture)
    .mockClear()
    .mockImplementationOnce(() => new Promise(() => {}));
  await render(opening);
  await vi.waitFor(() => expect(loadTexture).toHaveBeenCalledOnce());
  act(() => skip()?.click());
  expect(host.querySelector("canvas")).toBeNull();
  expect(host.textContent).toContain("Your Card is on its way");
  await render({ ...opening, stage: "delivered" });
  expect(onHandOver).not.toHaveBeenCalled();
  await render({ ...opening, stage: "delivered", landingReady: true });
  expect(onHandOver).toHaveBeenCalledOnce();
  expect(onDone).toHaveBeenCalledOnce();
});

it("lands once without a texture when delivery has no artwork", async () => {
  const onHandOver = vi.fn();
  const onDone = vi.fn();
  await render(props({ stage: "delivered", card: { name: "Otter", details: [] }, onHandOver, onDone }));
  await act(async () => {
    await vi.waitFor(() => expect(onHandOver).toHaveBeenCalledOnce());
  });
  await act(async () => {
    await vi.waitFor(() => expect(onDone).toHaveBeenCalledOnce());
  });
  expect(host.querySelector("canvas")).toBeNull();
});

it("a ready landing cannot bypass payment on the static path", async () => {
  const onHandOver = vi.fn();
  const landing = props({ stage: "confirming", forceNoWebgl: true, landingReady: true, onHandOver });
  await render(landing);
  await act(async () => new Promise<void>((resolve) => setTimeout(resolve, 250)));
  expect(onHandOver).not.toHaveBeenCalled();
  expect(skip()?.disabled).toBe(true);
  await render({ ...landing, stage: "delivered" });
  await act(async () => {
    await vi.waitFor(() => expect(onHandOver).toHaveBeenCalledOnce());
  });
});

it("does not strand a delivered Card behind a stalled Pack scene", async () => {
  const onHandOver = vi.fn();
  vi.mocked(loadTexture)
    .mockClear()
    .mockImplementationOnce(() => new Promise(() => {}));
  vi.useFakeTimers();
  try {
    await render(props({ stage: "delivered", landingReady: true, onHandOver }));
    await act(async () => vi.advanceTimersByTimeAsync(2500));
    await act(async () => vi.advanceTimersByTimeAsync(400));
    expect(onHandOver).toHaveBeenCalledOnce();
  } finally {
    vi.useRealTimers();
  }
});

type Manual = { advance: (ms: number) => void; scene: { elapsedAfterTear: number; hasCard?: boolean } };
const heldAtTheHold = async (onHandOver: () => void) => {
  await render(props({ stage: "opening", manual: true, onHandOver }));
  await vi.waitFor(() => expect(calls.tearable.at(-1)).toBe(true));
  const rip = (window as unknown as { __rip3d: Manual }).__rip3d;
  rip.scene.elapsedAfterTear = HOLD_AT_MS;
  await render(props({ stage: "delivered", manual: true, landingReady: true, onHandOver }));
  return rip;
};

it("holds a torn Pack for the Card's art when the Card's screen is ready first, so the burst still plays", async () => {
  const onHandOver = vi.fn();
  const rip = await heldAtTheHold(onHandOver);
  act(() => rip.advance(16));
  act(() => rip.advance(ART_WAIT_MS - 100));
  expect(host.querySelector("canvas")).not.toBeNull();
  rip.scene.hasCard = true;
  act(() => rip.advance(ART_WAIT_MS));
  expect(host.querySelector("canvas")).not.toBeNull();
  expect(onHandOver).not.toHaveBeenCalled();
});

it("lets the Card's screen take over when the art stays away past the wait at the hold", async () => {
  const onHandOver = vi.fn();
  const rip = await heldAtTheHold(onHandOver);
  act(() => rip.advance(16));
  act(() => rip.advance(ART_WAIT_MS));
  await vi.waitFor(() => expect(host.querySelector("canvas")).toBeNull(), { timeout: 500 });
  await vi.waitFor(() => expect(onHandOver).toHaveBeenCalledOnce());
});

it("keeps a warmed Pack interactive if the startup deadline fires before effect cleanup", async () => {
  const timers = vi.spyOn(globalThis, "setTimeout");
  await render(props({ stage: "delivered", landingReady: true }));
  const deadline = timers.mock.calls.find(([, ms]) => ms === BURST_MS)?.[0];
  expect(deadline).toBeTypeOf("function");
  await vi.waitFor(() => expect(calls.tearable.at(-1)).toBe(true));
  act(() => {
    if (typeof deadline === "function") deadline();
  });
  expect(host.querySelector("canvas")).not.toBeNull();
});
