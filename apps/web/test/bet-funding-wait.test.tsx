// @vitest-environment happy-dom
import { act } from "react";
import { afterEach, expect, it, vi } from "vitest";
import type { Market } from "../src/lib/pm/market";
import { createRoot } from "./helpers/dataRoot";

const mocks = vi.hoisted(() => ({ read: vi.fn() }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn() }) }));
vi.mock("../src/components/WalletContext", () => ({
  useWallet: () => ({ wallet: { address: "4swUjH2vW5yQxVv9bW6mY1bP6C3mQ1Ea2R7x8Z5TKWhR" } }),
}));
// The Cards and the limits are two reads; the test answers both from one stand-in.
vi.mock("../src/lib/data/cards", async () => {
  const { queryOptions } = await import("@tanstack/react-query");
  return {
    yoursRead: (owner: string) =>
      queryOptions({
        queryKey: ["wallet", owner, "yours"],
        queryFn: async () => (await mocks.read(owner)).yours,
      }),
  };
});
vi.mock("../src/lib/chain", () => ({
  readLimits: async () => ({ limits: (await mocks.read.mock.results.at(-1)?.value)?.limits }),
}));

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

it("once wanted, shows it is reading, then offers the Cards it read; opened again, offers them at once and reads them again behind", async () => {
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
  expect(mocks.read).toHaveBeenCalledTimes(1);
  await render(true);
  expect(seen.at(-1)?.reading).toBe(false);
  expect(seen.at(-1)?.funding?.limits).toBe(limits);
  expect(mocks.read).toHaveBeenCalledTimes(2);
  act(() => root.unmount());
});

it("offers only the wallet when the Cards or limits cannot be read", async () => {
  mocks.read.mockRejectedValue(new Error("rpc busy"));
  const { seen, render, root } = mount();
  await render(true);
  expect(seen.at(-1)).toEqual({ funding: undefined, reading: false });
  act(() => root.unmount());
});
