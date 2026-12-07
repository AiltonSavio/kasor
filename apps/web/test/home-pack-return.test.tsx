// @vitest-environment happy-dom
import { act } from "react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { candidates, type Pack, parseMachines } from "../src/lib/packs";
import machines from "./fixtures/pack-core-machines-devnet.json";
import { createRoot, type Root } from "./helpers/dataRoot";

const WALLET = { address: "4swUjH2vW5yQxVv9bW6mY1bP6C3mQ1Ea2R7x8Z5TKWhR", name: "Wallet" };
const reads = vi.hoisted(() => ({
  usdc: vi.fn(async () => 40_000_000n),
  sol: vi.fn(async () => 9_000_000n),
  claim: vi.fn(async () => 0n),
}));

vi.mock("next/navigation", () => ({
  useRouter: () => ({ refresh: () => undefined, push: () => undefined, prefetch: () => undefined }),
  useSearchParams: () => new URLSearchParams(),
  usePathname: () => "/",
}));
vi.mock("../src/components/WalletContext", () => ({
  useWallet: () => ({ wallet: WALLET, openConnect: () => undefined, setStarterFor: () => undefined }),
}));
vi.mock("../src/lib/chain", async (original) => ({
  ...(await original<typeof import("../src/lib/chain")>()),
  usdcBalance: reads.usdc,
  solBalance: reads.sol,
  readLimits: () => new Promise(() => undefined),
}));
vi.mock("../src/lib/claimRead", () => ({ readClaimBalance: reads.claim }));
vi.mock("../src/components/GuideProvider", () => ({ useGuide: () => ({}) }));
vi.mock("../src/components/RipProvider", () => ({ useRip: () => ({}) }));
vi.mock("../src/components/rip3d/Rip3D", () => ({ preloadRip3D: () => Promise.resolve() }));
vi.mock("../src/components/SiteHeader", () => ({ SiteHeader: () => null }));
vi.mock("../src/components/HomeMarkets", () => ({ HomeMarkets: () => null }));
vi.mock("../src/components/useNav", () => ({
  useShowsDevnetFunds: () => true,
  useShownNetwork: () => "devnet",
}));

const { App } = await import("../src/components/App");
const { DevnetStrip } = await import("../src/components/DevnetStrip");

const packs = candidates(parseMachines(machines));
const first = packs[0] as Pack;
const requested = () => vi.mocked(fetch).mock.calls.map(([url]) => String(url).split("?")[0]);
const flush = () => act(async () => void (await new Promise((resolve) => setTimeout(resolve, 0))));

let root: Root;
let host: HTMLElement;
beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string) =>
      url.startsWith("/api/packs/")
        ? Response.json({ items: [] })
        : url === "/api/packs"
          ? Response.json({ packs })
          : Response.json({ questions: [] }),
    ),
  );
  host = document.createElement("div");
  root = createRoot(host);
});
afterEach(() => {
  act(() => root.unmount());
  reads.usdc.mockClear();
  vi.unstubAllGlobals();
});

it("reads the wallet's USDC once for the home screen and the devnet strip together", async () => {
  await act(async () =>
    root.render(
      <>
        <App initialPacks={packs} catalogueAge={1000} />
        <DevnetStrip />
      </>,
    ),
  );
  await flush();
  expect(reads.usdc).toHaveBeenCalledTimes(1);
});

it("home, a pack, then home again: the second home draws its packs at once, asks for no list and reads the balance once", async () => {
  await act(async () => root.render(<App initialPacks={packs} catalogueAge={1000} />));
  await flush();
  await act(async () =>
    root.render(
      <App key="pack" view="pack" initialPackCode={first.code} initialPacks={packs} catalogueAge={2000} />,
    ),
  );
  await flush();
  vi.mocked(fetch).mockClear();
  reads.usdc.mockClear();

  // The same page cache, as in-app moves keep it, and no list from the server this time.
  await act(async () => root.render(<App key="home-again" />));
  expect(host.querySelector(".sk-packs")).toBeNull();
  expect(host.querySelector(".pack-info .pack-title")?.textContent).toBeTruthy();
  await flush();
  expect(requested()).not.toContain("/api/packs");
  // The balance is shown from the held copy and read again once for the arriving screen.
  expect(reads.usdc).toHaveBeenCalledTimes(1);
});

it("keeps the remembered share when the claim cannot be read, rather than forgetting it", async () => {
  localStorage.setItem(`kasor:share-waiting:${WALLET.address}`, "1");
  reads.claim.mockRejectedValueOnce(new Error("rpc busy"));
  await act(async () => root.render(<App initialPacks={packs} catalogueAge={1000} />));
  await flush();
  expect(localStorage.getItem(`kasor:share-waiting:${WALLET.address}`)).toBe("1");
});
