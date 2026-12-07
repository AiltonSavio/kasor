// @vitest-environment happy-dom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, expect, it, vi } from "vitest";
import type { Market } from "../src/lib/pm/market";

const mocks = vi.hoisted(() => ({ read: vi.fn() }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn() }) }));
vi.mock("../src/components/WalletContext", () => ({
  useWallet: () => ({ wallet: { address: "4swUjH2vW5yQxVv9bW6mY1bP6C3mQ1Ea2R7x8Z5TKWhR" } }),
}));
vi.mock("../src/lib/pm/betFundingRead", () => ({ readBetFunding: mocks.read }));

const { useBetFunding } = await import("../src/components/useBetFunding");

const market = { market: "63o6Jd6w2jLgHk97hx2Ly5F8WxpKVt1WfAEEXqv5W3Yp", end: 2_000_000_000 } as Market;
const limits = { maxLtvBps: 5000 } as never;

afterEach(() => {
  mocks.read.mockReset();
  vi.unstubAllGlobals();
});

const seen: ReturnType<typeof useBetFunding>[] = [];
function Probe({ wanted }: { wanted: boolean }) {
  seen.push(useBetFunding(market, 1_900_000_000, wanted));
  return null;
}

function mount() {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  seen.length = 0;
  const root = createRoot(document.createElement("div"));
  return { seen, render: (wanted: boolean) => act(async () => root.render(<Probe wanted={wanted} />)), root };
}

it("reads nothing, and loads none of the reading code, until a Card could be chosen to pay", async () => {
  const { seen, render, root } = mount();
  await render(false);
  expect(mocks.read).not.toHaveBeenCalled();
  expect(seen.at(-1)).toEqual({ funding: undefined, reading: false });
  act(() => root.unmount());
});

it("once wanted, shows it is reading, then offers the Cards it read, and does not read again when the sheet closes", async () => {
  let land: (read: unknown) => void = () => undefined;
  mocks.read.mockReturnValue(new Promise((resolve) => (land = resolve)));
  const { seen, render, root } = mount();
  await render(true);
  expect(mocks.read).toHaveBeenCalledWith("4swUjH2vW5yQxVv9bW6mY1bP6C3mQ1Ea2R7x8Z5TKWhR");
  expect(seen.at(-1)?.reading).toBe(true);
  await act(async () => land({ yours: { held: [], loans: [] }, limits }));
  expect(seen.at(-1)?.reading).toBe(false);
  expect(seen.at(-1)?.funding?.cards).toEqual([]);
  await render(false);
  await render(true);
  expect(mocks.read).toHaveBeenCalledTimes(1);
  expect(seen.at(-1)?.funding?.limits).toBe(limits);
  act(() => root.unmount());
});

it("offers only the wallet when the Cards or limits cannot be read", async () => {
  mocks.read.mockRejectedValue(new Error("rpc busy"));
  const { seen, render, root } = mount();
  await render(true);
  expect(seen.at(-1)).toEqual({ funding: undefined, reading: false });
  act(() => root.unmount());
});
