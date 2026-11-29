import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

vi.mock("../src/components/WalletContext", () => ({
  useWallet: () => ({
    wallet: { address: "4swUjH2vW5yQxVv9bW6mY1bP6C3mQ1Ea2R7x8Z5TKWhR", name: "Wallet" },
    chooseWallet: () => undefined,
  }),
}));
vi.mock("../src/components/useFunds", () => ({
  MAINNET: true,
  useFunds: () => ({
    balance: 100_000_000n,
    busy: false,
    error: undefined,
    starter: () => undefined,
    faucet: () => undefined,
    fundingAction: undefined,
    faucetAmount: 0,
  }),
}));

describe("the footer strip on mainnet", () => {
  it("shows no balance, no Devnet badge and no demo note", async () => {
    const { DevnetStrip } = await import("../src/components/DevnetStrip");
    const html = renderToStaticMarkup(<DevnetStrip />);
    expect(html).not.toContain("Balance");
    expect(html).not.toContain("Reading balance");
    expect(html).not.toContain("Devnet");
    expect(html).not.toContain("Demo wallet");
  });
});
