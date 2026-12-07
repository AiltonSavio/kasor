// @vitest-environment happy-dom
import { act, type ReactNode } from "react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { marketListRead } from "../src/lib/data/markets";
import type { Market } from "../src/lib/pm/market";
import { buildTitle, ruleFor } from "../src/lib/pm/rules";
import { createRoot, type Root } from "./helpers/dataRoot";

const WALLET = "4swUjH2vW5yQxVv9bW6mY1bP6C3mQ1Ea2R7x8Z5TKWhR";
const now = Math.floor(Date.now() / 1000);
const title = buildTitle({ kind: "volume", day: "2026-12-01", threshold: 12000 });
const market: Market = {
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

const mocks = vi.hoisted(() => ({
  client: undefined as undefined | import("@tanstack/react-query").QueryClient,
  usdc: vi.fn(async () => 40_000_000n),
  holdings: vi.fn(async (owner: string) => ({ owner, held: [], unlinked: [], closed: {} })),
  bet: vi.fn(),
}));
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: () => {} }), usePathname: () => "/" }));
vi.mock("../src/components/WalletContext", async () => {
  const { walletChanged } = await import("../src/lib/data/client");
  return {
    useWallet: () => ({
      wallet: { address: WALLET },
      openConnect: () => {},
      openAccount: () => {},
      // As in the page: the wallet's "funds moved" refreshes every read of the wallet.
      notifyFunded: () => mocks.client && void walletChanged(mocks.client, WALLET),
    }),
  };
});
vi.mock("../src/lib/chain", async (original) => ({
  ...(await original<typeof import("../src/lib/chain")>()),
  usdcBalance: mocks.usdc,
}));
vi.mock("../src/lib/pm/walletHoldings", () => ({ readWalletHoldings: mocks.holdings }));
vi.mock("../src/lib/pm/settings", async (original) => ({
  ...(await original<typeof import("../src/lib/pm/settings")>()),
  builder: "creator",
}));
vi.mock("../src/lib/pm/orders", () => ({ betWithOwnUsdc: mocks.bet }));
vi.mock("../src/components/SiteHeader", () => ({ SiteHeader: () => <header /> }));
vi.mock("../src/components/Dialog", () => ({
  Dialog: ({ open, children }: { open: boolean; children: ReactNode }) =>
    open ? <div role="dialog">{children}</div> : null,
}));

const { MarketScreen } = await import("../src/components/MarketScreen");

/** Set by a test to hold the market's own read until it lets it through. */
let holdMarket = false;
const asked: string[] = [];
let host: HTMLElement;
let root: Root;
const flush = () => act(async () => void (await new Promise((resolve) => setTimeout(resolve, 0))));

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal("matchMedia", () => ({
    matches: false,
    addEventListener: () => {},
    removeEventListener: () => {},
  }));
  asked.length = 0;
  holdMarket = false;
  vi.stubGlobal("fetch", async (url: string) => {
    asked.push(url.split("?")[0] as string);
    if (url.endsWith("/history"))
      return Response.json({ line: [], activity: [], volume: "0", traders: 0, trades24h: 0 });
    if (url.startsWith("/api/pm/markets/")) {
      if (holdMarket) await new Promise<void>(() => {});
      return Response.json({ market, open: true });
    }
    return Response.json({ markets: [market], closed: [] });
  });
  host = document.createElement("div");
  root = createRoot(host);
  mocks.client = root.client;
});
afterEach(() => {
  act(() => root.unmount());
  mocks.usdc.mockClear();
  mocks.holdings.mockClear();
  vi.unstubAllGlobals();
});

it("asks for the market's history once on arrival", async () => {
  await act(async () => root.render(<MarketScreen address={market.market} />));
  await flush();
  await flush();
  expect(asked.filter((u) => u.endsWith("/history"))).toHaveLength(1);
});

it("opened from the list, shows the market the list knew while its own read is on its way", async () => {
  root.client.setQueryData(marketListRead().queryKey, { markets: [market], closed: [] });
  holdMarket = true;
  await act(async () => root.render(<MarketScreen address={market.market} />));
  expect(host.querySelector('[aria-busy="true"]')).toBeNull();
  expect(host.querySelector(".ms-title")?.textContent).toBeTruthy();
});

it("after a bet, reads the balance and the wallet's positions again at once", async () => {
  mocks.bet.mockResolvedValue({ placed: true, signature: "5".repeat(87) });
  await act(async () => root.render(<MarketScreen address={market.market} side="yes" />));
  await flush();
  await flush();
  const before = { usdc: mocks.usdc.mock.calls.length, holdings: mocks.holdings.mock.calls.length };
  const markets = asked.filter((u) => u.startsWith("/api/pm/markets/") && !u.endsWith("/history")).length;
  const place = [...host.querySelectorAll('[role="dialog"] button')].find((b) =>
    b.textContent?.startsWith("Place bet"),
  ) as HTMLButtonElement | undefined;
  expect(place).toBeDefined();
  await act(async () => place?.click());
  await flush();
  expect(mocks.bet).toHaveBeenCalledTimes(1);
  expect(mocks.usdc.mock.calls.length).toBe(before.usdc + 1);
  expect(mocks.holdings.mock.calls.length).toBe(before.holdings + 1);
  expect(asked.filter((u) => u.startsWith("/api/pm/markets/") && !u.endsWith("/history")).length).toBe(
    markets + 1,
  );
});
