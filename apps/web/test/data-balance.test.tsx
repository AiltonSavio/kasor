// @vitest-environment happy-dom
import { QueryClientProvider } from "@tanstack/react-query";
import { act, type ReactNode } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

const WALLET = "4swUjH2vW5yQxVv9bW6mY1bP6C3mQ1Ea2R7x8Z5TKWhR";
const chain = vi.hoisted(() => ({ usdc: vi.fn(), sol: vi.fn() }));
vi.mock("../src/lib/chain", () => ({ usdcBalance: chain.usdc, solBalance: chain.sol }));

const { newDataClient, walletChanged } = await import("../src/lib/data/client");
const { useSol, useUsdcBalance } = await import("../src/lib/data/wallet");

let client: ReturnType<typeof newDataClient>;
const shown: Record<string, unknown> = {};
function Screen() {
  shown.screen = useUsdcBalance(WALLET).balance;
  return null;
}
function Dialog() {
  shown.dialog = useUsdcBalance(WALLET).balance;
  return null;
}
let accountRead: ReturnType<typeof useUsdcBalance> | undefined;
function Account() {
  accountRead = useUsdcBalance(WALLET);
  return null;
}
function Strip() {
  shown.sol = useSol(WALLET).sol;
  return null;
}

const flush = () => act(async () => void (await new Promise((resolve) => setTimeout(resolve, 0))));

const render = async (node: ReactNode) => {
  const root = createRoot(document.createElement("div"));
  await act(async () => root.render(<QueryClientProvider client={client}>{node}</QueryClientProvider>));
  return root;
};

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  client = newDataClient();
  chain.usdc.mockResolvedValue(25_000_000n);
  chain.sol.mockResolvedValue(9_000_000n);
});
afterEach(() => {
  client.clear();
  chain.usdc.mockReset();
  chain.sol.mockReset();
  vi.unstubAllGlobals();
});

it("reads the USDC balance once for the screen and the account dialog together", async () => {
  const root = await render(
    <>
      <Screen />
      <Dialog />
      <Strip />
    </>,
  );
  await flush();
  expect(chain.usdc).toHaveBeenCalledTimes(1);
  expect(chain.sol).toHaveBeenCalledTimes(1);
  expect(shown).toEqual({ screen: 25_000_000n, dialog: 25_000_000n, sol: 9_000_000n });
  act(() => root.unmount());
});

it("reads the balances again at once after the Player's action, and shows the new amount", async () => {
  const root = await render(
    <>
      <Screen />
      <Strip />
    </>,
  );
  await flush();
  chain.usdc.mockResolvedValue(0n);
  chain.sol.mockResolvedValue(8_000_000n);
  await act(async () => walletChanged(client, WALLET));
  await flush();
  expect(chain.usdc).toHaveBeenCalledTimes(2);
  expect(shown.screen).toBe(0n);
  expect(shown.sol).toBe(8_000_000n);
  act(() => root.unmount());
});

it("shows a balance from the saved copy only as the last visit's, refreshing, and never hands it on as the balance", async () => {
  const { restoreSavedVisit, saveVisit } = await import("../src/lib/data/savedVisit");
  const { usdcRead } = await import("../src/lib/data/wallet");
  const last = newDataClient();
  last.setQueryData(usdcRead(WALLET).queryKey, 40_000_000n, { updatedAt: Date.now() - 60_000 });
  const store = new Map<string, string>();
  const device = {
    getItem: (k: string) => store.get(k) ?? null,
    setItem: (k: string, v: string) => void store.set(k, v),
    removeItem: (k: string) => void store.delete(k),
  };
  saveVisit(last, device, { version: "v", owner: WALLET });
  restoreSavedVisit(client, device, { version: "v", owner: WALLET });
  let answer: (amount: bigint) => void = () => undefined;
  chain.usdc.mockReturnValue(new Promise<bigint>((resolve) => (answer = resolve)));

  const root = await render(<Account />);
  expect(accountRead).toMatchObject({ balance: undefined, saved: 40_000_000n });

  await act(async () => answer(25_000_000n));
  await flush();
  expect(accountRead).toMatchObject({ balance: 25_000_000n, saved: undefined });
  act(() => root.unmount());
});

it("hands on this visit's balance when it reads the same as the last visit's", async () => {
  const { restoreSavedVisit, saveVisit } = await import("../src/lib/data/savedVisit");
  const { usdcRead } = await import("../src/lib/data/wallet");
  const last = newDataClient();
  last.setQueryData(usdcRead(WALLET).queryKey, 25_000_000n, { updatedAt: Date.now() - 60_000 });
  const store = new Map<string, string>();
  const device = {
    getItem: (k: string) => store.get(k) ?? null,
    setItem: (k: string, v: string) => void store.set(k, v),
    removeItem: (k: string) => void store.delete(k),
  };
  saveVisit(last, device, { version: "v", owner: WALLET });
  restoreSavedVisit(client, device, { version: "v", owner: WALLET });
  let answer: (amount: bigint) => void = () => undefined;
  chain.usdc.mockReturnValue(new Promise<bigint>((resolve) => (answer = resolve)));

  const root = await render(<Account />);
  expect(accountRead).toMatchObject({ balance: undefined, saved: 25_000_000n });

  await act(async () => answer(25_000_000n));
  await flush();
  expect(accountRead).toMatchObject({ balance: 25_000_000n, saved: undefined });
  act(() => root.unmount());
});
