// @vitest-environment happy-dom
import { act, type ReactNode } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { buildTitle, ruleFor } from "../src/lib/pm/rules";
import { createRoot } from "./helpers/dataRoot";

const mocks = vi.hoisted(() => ({
  notifyFunded: vi.fn(),
  bet: vi.fn(),
  positionReads: 0,
  fundingWanted: [] as boolean[],
}));
vi.mock("../src/components/WalletContext", () => ({
  useWallet: () => ({
    wallet: { address: "4swUjH2vW5yQxVv9bW6mY1bP6C3mQ1Ea2R7x8Z5TKWhR" },
    openConnect: () => {},
    openAccount: () => {},
    notifyFunded: mocks.notifyFunded,
  }),
}));
vi.mock("../src/components/useFunds", () => ({ MAINNET: false }));
vi.mock("../src/lib/data/wallet", () => ({
  useUsdcBalance: () => ({ balance: 40_000_000n, failed: false }),
}));
vi.mock("../src/components/SiteHeader", () => ({ SiteHeader: () => <header /> }));
vi.mock("../src/components/useBetFunding", () => ({
  useBetFunding: (_market: unknown, _now: number, wanted: boolean) => {
    mocks.fundingWanted.push(wanted);
    return { funding: undefined, reading: false };
  },
}));
vi.mock("../src/lib/pm/orders", () => ({ betWithOwnUsdc: mocks.bet }));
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

const windowOf = (wide: boolean) =>
  vi.stubGlobal("matchMedia", () => ({
    matches: wide,
    addEventListener: () => {},
    removeEventListener: () => {},
  }));

describe("a bet from a market's screen (ticket 99)", () => {
  it("reads the wallet's balance and the market again after a bet that may have landed", async () => {
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    windowOf(false);
    const asked: string[] = [];
    vi.stubGlobal("fetch", async (url: string) => {
      asked.push(url);
      return url.endsWith("/history")
        ? { ok: false, status: 503, json: async () => ({}) }
        : {
            ok: true,
            status: 200,
            json: async () =>
              url.includes("/api/pm/markets/") ? { market, open: true } : { markets: [market] },
          };
    });
    mocks.bet.mockResolvedValue({ placed: false, maybe: true });
    const node = document.createElement("div");
    const root = createRoot(node);
    await act(async () => root.render(<MarketScreen address={market.market} side="yes" />));
    const marketReads = () => asked.filter((u) => u === `/api/pm/markets/${market.market}`).length;
    const readsBefore = marketReads();
    const place = [...node.querySelectorAll('[role="dialog"] button')].find((b) =>
      b.textContent?.startsWith("Place bet"),
    ) as HTMLButtonElement | undefined;
    await act(async () => place?.click());
    expect(mocks.bet).toHaveBeenCalledTimes(1);
    expect(mocks.notifyFunded).toHaveBeenCalledTimes(1);
    // The positions beside the market are refreshed through the cache: test/market-screen-cache.test.tsx.
    expect(marketReads()).toBe(readsBefore + 1);
    expect(node.querySelector('[role="alert"]')?.textContent).toContain("could not confirm");
    act(() => root.unmount());
  });
  it("on a wide screen chooses the side from the address in the panel beside the market, and bets from there", async () => {
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    windowOf(true);
    vi.stubGlobal("fetch", async (url: string) =>
      url.endsWith("/history")
        ? { ok: false, status: 503, json: async () => ({}) }
        : {
            ok: true,
            status: 200,
            json: async () =>
              url.includes("/api/pm/markets/") ? { market, open: true } : { markets: [market] },
          },
    );
    mocks.bet.mockReset().mockResolvedValue({ placed: true, signature: "5".repeat(87) });
    const node = document.createElement("div");
    const root = createRoot(node);
    await act(async () => root.render(<MarketScreen address={market.market} side="no" />));
    expect(node.querySelector('[role="dialog"]')).toBeNull();
    expect(node.querySelector('.ms-panel [aria-pressed="true"]')?.textContent).toMatch(/^No /);
    const place = [...node.querySelectorAll(".ms-panel button")].find((b) =>
      b.textContent?.startsWith("Place bet"),
    ) as HTMLButtonElement | undefined;
    await act(async () => place?.click());
    const [, pick] = mocks.bet.mock.calls[0] as unknown as [unknown, { side: string }];
    expect(pick.side).toBe("no");
    expect(node.querySelector(".ms-placed")?.textContent).toContain("Bet placed");
    act(() => root.unmount());
  });

  it("on a phone reads which Cards could pay only once the bet sheet opens; beside the market, at once", async () => {
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    vi.stubGlobal("fetch", async (url: string) =>
      url.endsWith("/history")
        ? { ok: false, status: 503, json: async () => ({}) }
        : {
            ok: true,
            status: 200,
            json: async () =>
              url.includes("/api/pm/markets/") ? { market, open: true } : { markets: [market] },
          },
    );
    windowOf(false);
    const node = document.createElement("div");
    const root = createRoot(node);
    mocks.fundingWanted.length = 0;
    await act(async () => root.render(<MarketScreen address={market.market} />));
    expect(mocks.fundingWanted).not.toContain(true);
    const yes = [...node.querySelectorAll(".ms-sides button")].find((b) =>
      b.textContent?.startsWith("Yes"),
    ) as HTMLButtonElement | undefined;
    await act(async () => yes?.click());
    expect(mocks.fundingWanted.at(-1)).toBe(true);
    act(() => root.unmount());

    windowOf(true);
    const wide = createRoot(document.createElement("div"));
    mocks.fundingWanted.length = 0;
    await act(async () => wide.render(<MarketScreen address={market.market} />));
    expect(mocks.fundingWanted.at(-1)).toBe(true);
    act(() => wide.unmount());
  });
});
