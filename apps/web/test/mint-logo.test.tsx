// @vitest-environment happy-dom
import { act } from "react";
import { expect, it, vi } from "vitest";
import { MintStore } from "@/components/tokens/MintStore";
import { mintIdentityRead } from "@/lib/data/tokenPacks";
import { createRoot } from "./helpers/dataRoot";

vi.mock("next/navigation", () => ({ useRouter: () => ({}), useSearchParams: () => new URLSearchParams() }));
vi.mock("@/components/tokens/useTokenCheckout", () => ({
  useTokenCheckout: () => ({ ripButton: { disabled: true }, recoveries: [] }),
}));
vi.mock("@/components/SiteHeader", () => ({ SiteHeader: () => null }));
vi.mock("@/lib/data/community", () => ({ usePublicPage: () => ({ data: null }) }));
vi.mock("@/lib/data/packs", () => ({ usePackList: () => ({ packs: [] }) }));
vi.mock("@/app/token-pack/preview/theme", async (original) => ({
  ...(await original<object>()),
  imageAt: async () => {
    throw new Error("Seal image blocked");
  },
}));

it("keeps the token logo when the seal fails and falls back only if the logo itself fails", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const host = document.createElement("div");
  const root = createRoot(host);
  const image = "https://coin-images.coingecko.com/coins/images/1/large/frog.png";
  const mint = "frog";
  try {
    root.client.setQueryData(mintIdentityRead(mint).queryKey, {
      network: "mainnet",
      mint,
      name: "Frog",
      symbol: "FROG",
      decimals: 6,
      image,
    });
    await act(async () => root.render(<MintStore mint={mint} />));
    const logo = host.querySelector("img.tk-logo");
    expect(logo?.getAttribute("src")).toBe(image);
    expect(logo?.getAttribute("crossorigin")).toBe("anonymous");
    await act(async () => {
      logo?.dispatchEvent(new Event("error"));
    });
    const plain = host.querySelector("img.tk-logo");
    expect(plain?.getAttribute("src")).toBe(image);
    expect(plain?.hasAttribute("crossorigin")).toBe(false);
    await act(async () => {
      plain?.dispatchEvent(new Event("error"));
    });
    expect(host.querySelector("svg.tk-logo")).toBeTruthy();
  } finally {
    act(() => root.unmount());
    vi.unstubAllGlobals();
  }
});
