// @vitest-environment happy-dom
import { act } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createRoot } from "./helpers/dataRoot";

let wallet: { restoring: boolean; wallet: { address: string } | undefined };
vi.mock("../src/components/WalletContext", () => ({
  useWallet: () => ({ ...wallet, openConnect: () => {}, openAccount: () => {}, notifyFunded: () => {} }),
}));
vi.mock("../src/components/useFunds", () => ({ MAINNET: false, useFunds: () => ({ balance: undefined }) }));
vi.mock("../src/components/SiteHeader", () => ({ SiteHeader: () => <header /> }));

const { PredictionsScreen } = await import("../src/components/PredictionsScreen");

afterEach(() => vi.unstubAllGlobals());
async function show() {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const node = document.createElement("div");
  await act(async () => createRoot(node).render(<PredictionsScreen />));
  return node;
}

describe("the Predictions page before the wallet is known", () => {
  it("shows the list skeleton while the wallet is being restored, not a blank page", async () => {
    wallet = { restoring: true, wallet: undefined };
    const node = await show();
    expect(node.querySelector('[aria-busy="true"]')?.getAttribute("aria-label")).toBe("Loading markets");
    expect(node.textContent).not.toContain("Connect a wallet");
  });
  it("shows the markets once it is known that there is no wallet: a Player can look before connecting", async () => {
    wallet = { restoring: false, wallet: undefined };
    vi.stubGlobal("fetch", async () => ({ ok: true, json: async () => ({ markets: [] }) }));
    const node = await show();
    expect(node.textContent).toContain("No markets are open right now.");
    expect(node.textContent).not.toContain("Connect a wallet to bet.");
  });
});
