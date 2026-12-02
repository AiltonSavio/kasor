// @vitest-environment happy-dom
// Ticket 97: Your Cards is a tab a visitor can open before connecting. It never leads nowhere.
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";

const openConnect = vi.fn();
vi.mock("../src/components/WalletContext", () => ({
  useWallet: () => ({ wallet: undefined, restoring: false, openConnect }),
}));
vi.mock("../src/components/SiteHeader", () => ({ SiteHeader: () => <header /> }));

const { CardsScreen } = await import("../src/components/CardsScreen");

afterEach(() => vi.unstubAllGlobals());

describe("Your Cards with no wallet connected", () => {
  it("says there are no Cards yet and points to a pack, and still offers to connect", async () => {
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    const node = document.createElement("div");
    await act(async () => createRoot(node).render(<CardsScreen />));
    expect(node.textContent).toContain("No Cards yet. Rip a pack to get your first.");
    const rip = [...node.querySelectorAll("a")].find((a) => a.textContent === "Rip a pack");
    expect(rip?.getAttribute("href")).toBe("/");
    const connect = [...node.querySelectorAll("button")].find((b) => b.textContent === "Connect wallet");
    expect(node.textContent).toContain("Already have Cards?");
    await act(async () => connect?.click());
    expect(openConnect).toHaveBeenCalledTimes(1);
  });
});
