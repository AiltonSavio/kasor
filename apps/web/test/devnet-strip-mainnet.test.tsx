import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

const funds = vi.hoisted(() => ({ reads: 0 }));

vi.mock("../src/components/WalletContext", () => ({
  useWallet: () => ({
    wallet: { address: "4swUjH2vW5yQxVv9bW6mY1bP6C3mQ1Ea2R7x8Z5TKWhR", name: "Wallet" },
    chooseWallet: () => undefined,
  }),
}));
vi.mock("../src/components/useFunds", () => ({
  MAINNET: true,
  useFunds: () => {
    funds.reads += 1;
    return {};
  },
}));

describe("the footer strip on mainnet", () => {
  it("renders nothing at all: no element, no funds read, no balance, badge or demo note", async () => {
    const { DevnetStrip } = await import("../src/components/DevnetStrip");
    expect(renderToStaticMarkup(<DevnetStrip />)).toBe("");
    expect(funds.reads).toBe(0);
  });
});
