// @vitest-environment happy-dom
import { act } from "react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { MintStore } from "@/components/tokens/MintStore";
import { mintIdentityRead } from "@/lib/data/tokenPacks";
import type { Pack } from "@/lib/packs";
import homePacks from "./fixtures/home/packs.json";
import { createRoot, type Root } from "./helpers/dataRoot";

const packs = (homePacks.packs as Pack[]).slice(0, 3);
const mint = "6fDFCq5NNN34ResinV9wHzWPSTnCpDzv5CfduNmZLd3g";
const image = "/dev/token-logos/orange.png";

vi.mock("next/navigation", () => ({
  useRouter: () => ({ replace: vi.fn(), push: vi.fn(), prefetch: vi.fn() }),
  useSearchParams: () => new URLSearchParams(window.location.search),
}));
vi.mock("@/components/SiteHeader", () => ({ SiteHeader: () => null }));
vi.mock("@/components/WalletContext", () => ({
  useWallet: () => ({ wallet: undefined, openConnect: vi.fn() }),
}));
vi.mock("@/components/RipProvider", () => ({ useRip: () => ({ begin: vi.fn() }) }));
vi.mock("@/lib/data/community", () => ({ usePublicPage: () => ({ data: null }) }));
vi.mock("@/lib/data/packs", async (original) => ({
  ...(await original<object>()),
  usePackList: () => ({ packs }),
}));

let host: HTMLDivElement;
let root: Root;
let written: string[];

async function open(search: string) {
  window.history.replaceState(null, "", `/${search}`);
  root.client.setQueryData(mintIdentityRead(mint).queryKey, {
    network: "mainnet",
    mint,
    name: "Moonfrog",
    symbol: "FROG",
    decimals: 6,
    image,
  });
  await act(async () => root.render(<MintStore mint={mint} />));
  await act(async () => {
    await vi.advanceTimersByTimeAsync(50);
  });
}
const named = (name: RegExp) =>
  [...host.querySelectorAll("button")].find((b) => name.test(b.getAttribute("aria-label") ?? b.textContent));

beforeEach(() => {
  vi.useFakeTimers();
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  written = [];
  vi.stubGlobal("navigator", {
    ...navigator,
    clipboard: { writeText: async (text: string) => void written.push(text) },
  });
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

it("copies the address from an icon that says so for a moment, then offers the copy again", async () => {
  await open(`?token=${mint}`);
  const copy = named(/^Copy address/);
  expect(copy?.getAttribute("aria-label")).toBe(`Copy address ${mint}`);
  expect(copy?.querySelector("svg[data-icon=copy]")).toBeTruthy();
  await act(async () => copy?.click());
  expect(written).toEqual([mint]);
  expect(copy?.getAttribute("aria-label")).toBe("Address copied");
  expect(copy?.querySelector("svg[data-icon=copied]")).toBeTruthy();
  await act(async () => {
    await vi.advanceTimersByTimeAsync(2500);
  });
  expect(copy?.getAttribute("aria-label")).toBe(`Copy address ${mint}`);
  expect(copy?.querySelector("svg[data-icon=copy]")).toBeTruthy();
});

it("keeps saying Copied for a moment after the last of two copies", async () => {
  await open(`?token=${mint}`);
  const copy = named(/^Copy link$/);
  await act(async () => copy?.click());
  await act(async () => {
    await vi.advanceTimersByTimeAsync(1500);
  });
  await act(async () => copy?.click());
  await act(async () => {
    await vi.advanceTimersByTimeAsync(1500);
  });
  expect(copy?.textContent).toBe("Copied");
});

it("copies the token's link from an icon that says so for a moment", async () => {
  await open(`?token=${mint}`);
  const copy = named(/^Copy link$/);
  await act(async () => copy?.click());
  expect(written).toEqual([`${window.location.origin}/?token=${mint}`]);
  expect(copy?.textContent).toBe("Copied");
  await act(async () => {
    await vi.advanceTimersByTimeAsync(2500);
  });
  expect(copy?.textContent).toBe("Copy link");
});

it("puts the token's small logo beside the back arrow of a Pack's own screen", async () => {
  await open(`?token=${mint}&pack=${packs[0].code}&details=1`);
  const back = host.querySelector('.mint-pack a.back-arrow[aria-label="Back to Packs"]');
  expect(back).toBeTruthy();
  expect(host.querySelector(".mint-pack .pack-page-bar img.tk-logo")?.getAttribute("src")).toBe(image);
  expect(host.textContent).not.toContain("See what's inside");
  expect(host.querySelector('[aria-label="See what\'s inside"]')).toBeNull();
  expect(host.querySelector("h1")?.textContent).toBe("Packs for FROG");
});

it("keeps the shelf's back row free of the logo: the token bar already shows it", async () => {
  await open(`?token=${mint}`);
  expect(host.querySelectorAll("img.tk-logo")).toHaveLength(1);
  expect(host.querySelector(".tk-token img.tk-logo")).toBeTruthy();
});
