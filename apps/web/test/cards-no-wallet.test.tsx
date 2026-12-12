// @vitest-environment happy-dom
import { act } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createRoot } from "./helpers/dataRoot";

const openConnect = vi.fn();
vi.mock("../src/components/WalletContext", () => ({
  useWallet: () => ({ wallet: undefined, restoring: false, openConnect }),
}));
vi.mock("../src/components/SiteHeader", () => ({ SiteHeader: () => <header /> }));

const { CardsScreen } = await import("../src/components/CardsScreen");

afterEach(() => vi.unstubAllGlobals());

describe("Your Cards with no wallet connected", () => {
  it("says there are no Cards yet and points to token discovery, and still offers to connect", async () => {
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    const node = document.createElement("div");
    await act(async () => createRoot(node).render(<CardsScreen />));
    expect(node.textContent).toContain("No Cards yet. Choose a token to open your first Pack.");
    const findToken = [...node.querySelectorAll("a")].find((a) => a.textContent === "Find a token");
    expect(findToken?.getAttribute("href")).toBe("/");
    const connect = [...node.querySelectorAll("button")].find((b) => b.textContent === "Connect wallet");
    expect(node.textContent).toContain("Already have Cards?");
    await act(async () => connect?.click());
    expect(openConnect).toHaveBeenCalledTimes(1);
  });
});
