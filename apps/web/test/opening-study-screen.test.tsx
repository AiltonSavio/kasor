// @vitest-environment happy-dom
import { act } from "react";
import { expect, it, vi } from "vitest";
import Selector from "@/app/dev/rip3d/Study";
import { createRoot } from "./helpers/dataRoot";

it("keeps Skip behind delivery and hands over once on the static path", () => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  const host = document.createElement("div");
  const root = createRoot(host);
  const done = vi.fn(),
    hand = vi.fn();
  const render = (ready: boolean) =>
    act(() =>
      root.render(
        <Selector
          initial="peel"
          finished={false}
          replay={vi.fn()}
          run={1}
          imageUrl="/slab.webp"
          rip={{
            price: 25,
            accent: "#fff",
            card: ready ? { name: "Glimmer Otter", details: [] } : undefined,
            getSlabRect: () => undefined,
            onHandOver: hand,
            onDone: done,
            reducedMotion: true,
          }}
        />,
      ),
    );
  try {
    render(false);
    expect(host.querySelector("canvas")).toBeNull();
    const surface = host.querySelector<HTMLButtonElement>(".opening-touch");
    if (!surface) throw new Error("Missing gesture surface");
    surface.setPointerCapture = vi.fn();
    const pointer = (type: string, clientY: number) =>
      act(() => {
        surface.dispatchEvent(
          new PointerEvent(type, { pointerId: 1, isPrimary: true, bubbles: true, clientY }),
        );
      });
    pointer("pointerdown", 100);
    pointer("pointermove", 280);
    pointer("pointercancel", 280);
    pointer("pointerup", 280);
    expect(surface.disabled).toBe(false);
    act(() => host.querySelector<HTMLButtonElement>(".rip3d-skip")?.click());
    expect(host.textContent).toContain("Your Card is on its way");
    expect(hand).not.toHaveBeenCalled();
    render(true);
    render(true);
    expect(hand).toHaveBeenCalledTimes(1);
    expect(done).toHaveBeenCalledTimes(1);
  } finally {
    act(() => root.unmount());
  }
});

it("can skip after tapping while the scene is still loading", () => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  const host = document.createElement("div");
  const root = createRoot(host);
  const done = vi.fn();
  try {
    act(() =>
      root.render(
        <Selector
          initial="snap"
          finished={false}
          replay={vi.fn()}
          run={1}
          imageUrl="/slab.webp"
          rip={{
            price: 25,
            accent: "#fff",
            card: { name: "Glimmer Otter", details: [] },
            getSlabRect: () => undefined,
            onHandOver: vi.fn(),
            onDone: done,
          }}
        />,
      ),
    );
    act(() => host.querySelector<HTMLButtonElement>(".opening-touch")?.click());
    expect(done).not.toHaveBeenCalled();
    act(() => host.querySelector<HTMLButtonElement>(".rip3d-skip")?.click());
    expect(done).toHaveBeenCalledTimes(1);
  } finally {
    act(() => root.unmount());
  }
});
