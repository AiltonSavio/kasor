// @vitest-environment happy-dom
import { act } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { walletChanged } from "../src/lib/data/client";
import { createRoot, type Root } from "./helpers/dataRoot";

const OWNER = "4swUjH2vW5yQxVv9bW6mY1bP6C3mQ1Ea2R7x8Z5TKWhR";
const MARKET = "So11111111111111111111111111111111111111112";
const submitOrder = vi.fn(async (_wallet: unknown, _order: unknown) => "claimsig");
let winner = 1;
let tokens = 9_500_000;

vi.mock("../src/components/WalletContext", () => ({ useWallet: () => ({ wallet: { address: OWNER } }) }));
vi.mock("../src/lib/pm/settings", () => ({
  builder: "creator",
  marketClient: async () => ({
    fetchMarket: async () => ({
      yesMint: { toBase58: () => "yes" },
      noMint: { toBase58: () => "no" },
      winningSide: winner,
      endTs: { toNumber: () => 1_000 },
    }),
  }),
}));
vi.mock("../src/lib/pm/client", () => ({
  balance: async () => tokens,
  readMarket: (_key: unknown, m: { winningSide: number }) => ({
    title: "Packs bought on 2026-12-05 UTC: more than 3000?",
    winner: m.winningSide,
    start: 0,
    end: 1_000,
    last: 0,
    yes: 10_000_000,
    no: 10_000_000,
    liquidity: 120_000,
  }),
}));
vi.mock("../src/lib/pm/orders", () => ({
  submitOrder: (wallet: unknown, order: unknown) => submitOrder(wallet, order),
}));
vi.mock("../src/lib/pm/position", () => ({
  remember: vi.fn(),
  remembered: () => null,
}));
vi.mock("@solana/web3.js", () => ({
  PublicKey: class {
    constructor(public key: string) {}
  },
}));

const { PmPosition } = await import("../src/components/PmPosition");

let node: HTMLDivElement;
let root: Root;
beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  node = document.createElement("div");
  root = createRoot(node);
  submitOrder.mockClear();
});
afterEach(() => {
  act(() => root.unmount());
  vi.unstubAllGlobals();
});
const show = () =>
  act(async () =>
    root.render(<PmPosition position={{ market: MARKET, side: "yes", title: "t", owner: OWNER }} />),
  );
const claimButton = () => [...node.querySelectorAll("button")].find((b) => b.textContent?.includes("Claim"));

describe("claiming a bet placed with the wallet's own USDC", () => {
  it("a won holding with no remembered Loan offers the whole balance and sends one claim order for it", async () => {
    winner = 1;
    tokens = 9_500_000;
    await show();
    expect(claimButton()?.textContent).toContain("$9.50");
    await act(async () => claimButton()?.click());
    expect(submitOrder).toHaveBeenCalledTimes(1);
    expect(submitOrder.mock.calls[0]?.[1]).toEqual({
      kind: "claim",
      owner: OWNER,
      market: MARKET,
      side: "yes",
      amount: 9_500_000,
      minimum: 0,
    });
    expect(node.querySelector(".pos-card-result")?.textContent).toBe("Claimed");
    expect(claimButton()).toBeUndefined();
    // The confirmation refreshes every read of the wallet; a node that has not caught up still shows the shares.
    await act(async () => walletChanged(root.client, OWNER));
    await act(async () => new Promise((resolve) => setTimeout(resolve, 0)));
    expect(node.querySelector(".pos-card-result")?.textContent).toBe("Claimed");
    expect(claimButton()).toBeUndefined();
  });
  it("offers nothing on a lost side or a market still waiting for its result", async () => {
    winner = 2;
    await show();
    expect(claimButton()).toBeUndefined();
    expect(node.querySelector(".pos-card-result")?.textContent).toBe("Lost");
    winner = 0;
    await show();
    expect(claimButton()).toBeUndefined();
  });
});
