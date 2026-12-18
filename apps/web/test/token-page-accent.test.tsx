// @vitest-environment happy-dom
import { act } from "react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { MintStore } from "@/components/tokens/MintStore";
import { logoAccentRead, mintIdentityRead } from "@/lib/data/tokenPacks";
import type { Draft, Published } from "@/lib/tokenPack/community";
import { createRoot } from "./helpers/dataRoot";

const page = vi.hoisted(() => ({ current: null as Published | null }));
vi.mock("next/navigation", () => ({ useRouter: () => ({}), useSearchParams: () => new URLSearchParams() }));
vi.mock("@/components/tokens/useTokenCheckout", () => ({
  useTokenCheckout: () => ({ ripButton: { disabled: true }, recoveries: [] }),
}));
vi.mock("@/components/SiteHeader", () => ({ SiteHeader: () => null }));
vi.mock("@/lib/data/community", async (original) => ({
  ...(await original<object>()),
  usePublicPage: () => ({ data: page.current }),
  countVisit: async () => {},
}));
vi.mock("@/lib/data/packs", () => ({ usePackList: () => ({ packs: [] }) }));

const mint = "bonk";
const image = "https://coin-images.coingecko.com/coins/images/28600/large/bonk.jpg";
const BONK = { network: "mainnet" as const, mint, name: "Bonk", symbol: "Bonk", decimals: 5, image };
const ORANGE = { accent: "#f7931a", ink: "#000000", text: "#f7931a", fromLogo: true };

let host: HTMLDivElement;
let root: ReturnType<typeof createRoot>;
beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  host = document.createElement("div");
  root = createRoot(host);
  root.client.setQueryData(mintIdentityRead(mint).queryKey, BONK);
});
afterEach(() => {
  act(() => root.unmount());
  page.current = null;
  vi.unstubAllGlobals();
});

const store = () => host.querySelector<HTMLElement>(".mint-store");

it("shows Ben the skeleton, not a gold page, while Bonk's logo loads, and gold once it is too slow", async () => {
  vi.useFakeTimers();
  vi.spyOn(HTMLImageElement.prototype, "decode").mockReturnValue(new Promise(() => {}));
  try {
    await act(async () => root.render(<MintStore mint={mint} />));
    expect(host.querySelector("h1.tk-name")).toBeNull();
    expect(store()?.style.getPropertyValue("--token-accent")).toBe("");
    await act(async () => vi.advanceTimersByTimeAsync(2500));
    expect(host.querySelector("h1.tk-name")).toBeTruthy();
    // Gold is Kasor's own look: nothing is swapped.
    expect(store()?.style.getPropertyValue("--token-accent")).toBe("");
  } finally {
    vi.useRealTimers();
    vi.restoreAllMocks();
  }
});

it("draws Bonk's page in Bonk's orange, with its ink, from the first paint of the token", async () => {
  root.client.setQueryData(logoAccentRead(image).queryKey, ORANGE);
  await act(async () => root.render(<MintStore mint={mint} />));
  expect(host.querySelector("h1.tk-name")).toBeTruthy();
  expect(store()?.style.getPropertyValue("--token-accent")).toBe("#f7931a");
  expect(store()?.style.getPropertyValue("--token-ink")).toBe("#000000");
});

it("keeps a creator's saved colour on the creator's page, without waiting on the logo", async () => {
  const draft: Draft = {
    mint,
    title: "Bonk Pack Club",
    intro: "",
    social: "https://example.com https://x.com/bonk https://t.me/bonk",
    logo: "",
    wrapper: "",
    background: "",
    color: "#2563eb",
    ground: "#07090c",
    finish: "Foil",
    packs: [],
    prefer: "",
  };
  page.current = { id: "p1", revision: 1, draft };
  vi.spyOn(HTMLImageElement.prototype, "decode").mockReturnValue(new Promise(() => {}));
  try {
    await act(async () => root.render(<MintStore mint={mint} />));
    expect(store()?.style.getPropertyValue("--token-accent")).toBe("#2563eb");
    expect(host.querySelectorAll(".tk-token .token-links a")).toHaveLength(3);
    expect(host.textContent).not.toContain("Bonk Pack Club");
    expect(store()?.style.getPropertyValue("--token-ink")).toBe("#ffffff");
    // The blue as Copy link's words is lighter, to read on the page.
    expect(store()?.style.getPropertyValue("--token-text")).not.toBe("#2563eb");
    expect(host.querySelectorAll(".tk-token .token-links a")).toHaveLength(3);
    expect(host.textContent).not.toContain("Bonk Pack Club");
  } finally {
    vi.restoreAllMocks();
  }
});
