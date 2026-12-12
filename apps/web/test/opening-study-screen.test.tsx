// @vitest-environment happy-dom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vitest";
import Selector from "@/app/dev/rip3d/Study";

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
