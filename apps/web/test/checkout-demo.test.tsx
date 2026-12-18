// @vitest-environment happy-dom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vitest";
import { CheckoutDemo } from "@/components/developers/CheckoutDemo";

vi.mock("@kasor/checkout", async (original) => ({
  ...(await original<typeof import("@kasor/checkout")>()),
  readCheckoutReturn: () => ({ session: "a".repeat(32), status: "closed" }),
}));
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

it("shows the unresolved swap after closing the popup without raising the demo balance", async () => {
  const host = document.createElement("div");
  const root = createRoot(host);
  vi.stubGlobal("fetch", async () => Response.json({ state: "sold", credited: "0", swapUnverified: true }));
  try {
    await act(async () => root.render(<CheckoutDemo />));
    expect(host.querySelector("[aria-live]")?.textContent).toBe(
      "The swap into SOL could not be confirmed. Check your wallet; no other swap is made for this sale.",
    );
    expect(localStorage.getItem("kasor:checkout-demo-balance")).toBe("1000000000");
  } finally {
    act(() => root.unmount());
    vi.unstubAllGlobals();
  }
});
