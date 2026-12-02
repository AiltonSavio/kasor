// @vitest-environment happy-dom
// Ticket 97: the tab bar is put away while a full-screen flow is up, and comes back when it ends.
import { act } from "react";
import { createRoot } from "react-dom/client";
import { describe, expect, it, vi } from "vitest";
import { TabBar } from "../src/components/Navigation";
import { useFullScreenFlow } from "../src/components/useNav";

vi.mock("next/navigation", () => ({ usePathname: () => "/cards" }));

function Flow() {
  useFullScreenFlow("approval");
  return null;
}

describe("the tab bar and a full-screen flow", () => {
  it("is out of reach of taps, keys and screen readers while the flow is on screen, and back when it leaves", async () => {
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    const node = document.createElement("div");
    const root = createRoot(node);
    const show = (flow: boolean) =>
      act(async () =>
        root.render(
          <>
            <TabBar />
            {flow ? <Flow /> : null}
          </>,
        ),
      );
    const bar = () => node.querySelector("nav.tabbar");
    await show(false);
    expect(bar()?.hasAttribute("inert")).toBe(false);
    await show(true);
    expect(bar()?.hasAttribute("inert")).toBe(true);
    expect(bar()?.querySelectorAll("a")).toHaveLength(3);
    await show(false);
    expect(bar()?.hasAttribute("inert")).toBe(false);
    act(() => root.unmount());
    vi.unstubAllGlobals();
  });
});
