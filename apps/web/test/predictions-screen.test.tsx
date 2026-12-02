// @vitest-environment happy-dom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";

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

describe("a Player who picks a side and then connects", () => {
  it("keeps the market and the side they picked", async () => {
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    vi.stubGlobal("matchMedia", () => ({
      matches: false,
      addEventListener: () => {},
      removeEventListener: () => {},
    }));
    const now = Math.floor(Date.now() / 1000);
    const market = {
      title: "Will it be even?",
      market: "even",
      start: now - 3600,
      end: now + 43_200,
      last: now - 3600,
      yes: 10_000_000,
      no: 10_000_000,
      liquidity: 120_000,
      winner: 0,
      creator: "creator",
      mint: "currency",
    };
    vi.stubGlobal("fetch", async () => ({ ok: true, json: async () => ({ markets: [market] }) }));
    wallet = { restoring: false, wallet: undefined };
    const node = document.createElement("div");
    const root = createRoot(node);
    await act(async () => root.render(<PredictionsScreen />));
    const no = () => [...node.querySelectorAll<HTMLButtonElement>(".answer-keys button")][1];
    await act(async () => [...node.querySelectorAll<HTMLButtonElement>(".mk-sides button")][1]?.click());
    expect(no()?.getAttribute("aria-pressed")).toBe("true");
    wallet = { restoring: false, wallet: { address: "4swUjH2vW5yQxVv9bW6mY1bP6C3mQ1Ea2R7x8Z5TKWhR" } };
    await act(async () => root.render(<PredictionsScreen />));
    expect(node.textContent).toContain("Place bet");
    expect(no()?.getAttribute("aria-pressed")).toBe("true");
    act(() => root.unmount());
  });
});
