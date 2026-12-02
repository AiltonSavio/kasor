// @vitest-environment happy-dom
import { act, type ReactNode } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";
import { buildTitle, ruleFor } from "../src/lib/pm/rules";

const mocks = vi.hoisted(() => ({
  notifyFunded: vi.fn(),
  bet: vi.fn(),
  positionReads: 0,
}));
vi.mock("../src/components/WalletContext", () => ({
  useWallet: () => ({
    wallet: { address: "4swUjH2vW5yQxVv9bW6mY1bP6C3mQ1Ea2R7x8Z5TKWhR" },
    openConnect: () => {},
    openAccount: () => {},
    notifyFunded: mocks.notifyFunded,
  }),
}));
vi.mock("../src/components/useFunds", () => ({ MAINNET: false, useFunds: () => ({ balance: 40_000_000n }) }));
vi.mock("../src/components/SiteHeader", () => ({ SiteHeader: () => <header /> }));
vi.mock("../src/lib/pm/position", () => ({ betWithOwnUsdc: mocks.bet }));
vi.mock("../src/components/PmWalletPositions", async () => {
  const { useEffect } = await import("react");
  return {
    PmWalletPositions: () => {
      useEffect(() => {
        mocks.positionReads += 1;
      }, []);
      return <section className="pos-section" />;
    },
  };
});
vi.mock("../src/components/Dialog", () => ({
  Dialog: ({ open, children }: { open: boolean; children: ReactNode }) =>
    open ? <div role="dialog">{children}</div> : null,
}));

const { MarketScreen } = await import("../src/components/MarketScreen");

const now = Math.floor(Date.now() / 1000);
const title = buildTitle({ kind: "volume", day: "2026-12-01", threshold: 12000 });
const market = {
  title,
  market: "63o6Jd6w2jLgHk97hx2Ly5F8WxpKVt1WfAEEXqv5W3Yp",
  start: now - 3600,
  end: now + 43_200,
  last: now - 3600,
  yes: 10_000_000,
  no: 10_000_000,
  liquidity: 120_000,
  winner: 0,
  creator: "creator",
  mint: "currency",
  rule: ruleFor(title, "devnet"),
};

afterEach(() => vi.unstubAllGlobals());

describe("a bet from a market's screen (ticket 99)", () => {
  it("reads the wallet's balance and its bet here again after a bet that may have landed", async () => {
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    vi.stubGlobal("fetch", async (url: string) => ({
      ok: true,
      status: 200,
      json: async () => (url.includes("/api/pm/markets/") ? { market, open: true } : { markets: [market] }),
    }));
    mocks.bet.mockResolvedValue({ placed: false, maybe: true });
    const node = document.createElement("div");
    const root = createRoot(node);
    await act(async () => root.render(<MarketScreen address={market.market} side="yes" />));
    const readsBefore = mocks.positionReads;
    const place = [...node.querySelectorAll("button")].find((b) => b.textContent?.startsWith("Place bet"));
    await act(async () => place?.click());
    expect(mocks.bet).toHaveBeenCalledTimes(1);
    expect(mocks.notifyFunded).toHaveBeenCalledTimes(1);
    expect(mocks.positionReads).toBe(readsBefore + 1);
    expect(node.querySelector('[role="alert"]')?.textContent).toContain("could not confirm");
    act(() => root.unmount());
  });
});
