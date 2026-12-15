// @vitest-environment happy-dom
import { act } from "react";
import { afterEach, expect, it, vi } from "vitest";
import { MintPage } from "@/components/tokens/MintPage";
import { MintStore } from "@/components/tokens/MintStore";
import { createRoot } from "./helpers/dataRoot";

vi.mock("next/navigation", () => ({ useSearchParams: () => new URLSearchParams() }));
vi.mock("@/components/SiteHeader", () => ({ SiteHeader: () => null }));
vi.mock("@/lib/data/community", () => ({ usePublicPage: () => ({ data: null }) }));
vi.mock("@/lib/data/packs", () => ({ usePackList: () => ({ packs: [] }) }));

const MINT = "4CxjZyMNoF1p6eXHXHv1TWpS2X47CuUmLwtGe18spump";
const IMAGE = "https://coin-images.coingecko.com/coins/images/1/small/frog.png";

let unmount = () => {};
afterEach(() => {
  unmount();
  vi.unstubAllGlobals();
});

/** Ana opens the token page of a mint the server refuses with `status` and `body`. */
async function opened(status: number, body: object) {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal("fetch", async () => Response.json(body, { status }));
  const host = document.createElement("div");
  const root = createRoot(host);
  await act(async () => root.render(<MintStore mint={MINT} />));
  await act(async () => {
    await new Promise((r) => setTimeout(r, 0));
  });
  unmount = () => act(() => root.unmount());
  return { host, text: host.textContent ?? "" };
}

const findAnother = (host: HTMLElement) =>
  [...host.querySelectorAll("a")].find((a) => a.textContent?.trim() === "Find another token");

it("keeps an unpriced token's mark, name and mint, with the reason and Find another token under it", async () => {
  const { host, text } = await opened(503, {
    code: "NO_PRICE",
    error: "CoinGecko has no price for this token right now: nothing has traded it lately.",
    token: { mint: MINT, name: "Moonfrog", symbol: "FROG", image: IMAGE },
  });
  expect(host.querySelector("h1")?.textContent).toContain("FROG");
  expect(text).toContain("Moonfrog");
  expect(host.querySelector("img.tk-logo")?.getAttribute("src")).toBe(IMAGE);
  expect(host.querySelector(".mint-address")?.getAttribute("aria-label")).toBe(`Copy address ${MINT}`);
  expect(text).toContain("nothing has traded it lately");
  expect(findAnother(host)?.getAttribute("href")).toBe("/");
  expect(host.querySelector(".tk-problem-box, [role=alert]")).toBeNull();
});

it("names an address CoinGecko does not list as an unknown token, under a plain mark", async () => {
  const { host, text } = await opened(404, {
    code: "UNKNOWN_TOKEN",
    error: "CoinGecko lists no Solana token at this address.",
  });
  expect(host.querySelector("h1")?.textContent).toContain("Unknown token");
  expect(host.querySelector("svg.tk-logo")).toBeTruthy();
  expect(host.querySelector(".mint-address")?.getAttribute("aria-label")).toBe(`Copy address ${MINT}`);
  expect(text).toContain("CoinGecko lists no Solana token at this address.");
  expect(findAnother(host)?.getAttribute("href")).toBe("/");
});

it("words that are no Solana address get the same screen, with no token header", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const host = document.createElement("div");
  const root = createRoot(host);
  await act(async () => root.render(<MintPage query={{ token: "FROG" }} />));
  unmount = () => act(() => root.unmount());
  expect(host.querySelector(".mint-unavailable h2")?.textContent).toBe("Token not found");
  expect(host.textContent).toContain("That is not a Solana token address.");
  expect(findAnother(host)?.getAttribute("href")).toBe("/");
  expect(host.querySelector(".tk-token, [role=alert]")).toBeNull();
});
