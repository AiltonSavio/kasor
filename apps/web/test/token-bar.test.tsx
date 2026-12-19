// @vitest-environment happy-dom
import { act } from "react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { ToastProvider } from "@/components/Toasts";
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
  window.history.replaceState(null, "", `/tokens/${mint}${search}`);
  root.client.setQueryData(mintIdentityRead(mint).queryKey, {
    network: "mainnet",
    mint,
    name: "Moonfrog",
    symbol: "FROG",
    decimals: 6,
    image,
  });
  await act(async () =>
    root.render(
      <ToastProvider>
        <MintStore mint={mint} />
      </ToastProvider>,
    ),
  );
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
  await open("");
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
  await open("");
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
  await open("");
  const copy = named(/^Copy link$/);
  await act(async () => copy?.click());
  expect(written).toEqual([`${window.location.origin}/tokens/${mint}`]);
  expect(copy?.textContent).toBe("Copied");
  await act(async () => {
    await vi.advanceTimersByTimeAsync(2500);
  });
  expect(copy?.textContent).toBe("Copy link");
});

it("puts the token's small logo beside the back arrow of a Pack's own screen", async () => {
  await open(`?pack=${packs[0].code}&details=1`);
  const back = host.querySelector('.mint-pack a.back-arrow[aria-label="Back to Packs"]');
  expect(back).toBeTruthy();
  expect(host.querySelector(".mint-pack .pack-page-bar img.tk-logo")?.getAttribute("src")).toBe(image);
  expect(host.textContent).not.toContain("See what's inside");
  expect(host.querySelector('[aria-label="See what\'s inside"]')).toBeNull();
  expect(host.querySelector("h1")?.textContent).toBe("FROG Packs");
});

it("keeps the shelf's back row free of the logo: the token bar already shows it", async () => {
  await open("");
  expect(host.querySelectorAll("img.tk-logo")).toHaveLength(1);
  expect(host.querySelector(".tk-token img.tk-logo")).toBeTruthy();
});

it("keeps the entrance when choosing another Pack and opening details", async () => {
  await open(`?pack=${packs[0].code}&entrance=telegram`);
  expect(host.querySelector(".pack-title-link")?.getAttribute("href")).toBe(
    `/tokens/${mint}?pack=${packs[0].code}&entrance=telegram&details=1`,
  );
  act(() => {
    host
      .querySelector("[role=slider]")
      ?.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowRight", bubbles: true }));
  });
  expect(window.location.search).toBe(`?pack=${packs[1].code}&entrance=telegram`);
});
it("opens only the requested Pack with its entrance on the back link", async () => {
  await open(`?pack=${packs[1].code}&entrance=discord&details=1`);
  expect(host.querySelector(".mint-pack .pack-title")?.textContent).toBe(packs[1].name);
  expect(host.querySelector(".mint-pack .back-arrow")?.getAttribute("href")).toBe(
    `/tokens/${mint}?pack=${packs[1].code}&entrance=discord`,
  );
});
it("says a missing Pack in a toast over the normal shelf, standing on the first Pack", async () => {
  await open("?pack=gone&details=1&entrance=share");
  expect(host.querySelector(".mint-pack")).toBeNull();
  expect(document.body.textContent).toContain("That Pack is no longer on this page.");
  expect(host.textContent).not.toContain("That Pack is no longer on this page.");
  expect(host.querySelector(".pack-title")?.textContent).toBe(packs[0].name);
});

it("explains a stale link even when the page has no Packs left", async () => {
  const saved = packs.splice(0);
  try {
    await open("?pack=gone&details=1");
    expect(host.textContent).toContain("That Pack is no longer on this page.");
    expect(host.querySelector(".rip")).toBeNull();
  } finally {
    packs.push(...saved);
  }
});
