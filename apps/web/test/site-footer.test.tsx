// @vitest-environment happy-dom
import { act } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createRoot } from "./helpers/dataRoot";

vi.mock("../src/lib/operator", () => ({
  TERMS_AVAILABLE_NOW: {
    network: "devnet",
    operatorName: "Operator",
    operatorEmail: "hello@example.com",
    approved: false,
  },
}));
vi.mock("next/navigation", () => ({ usePathname: () => "/" }));
const opened: (string | undefined)[] = [];
vi.mock("../src/components/GuideProvider", () => ({
  useGuide: () => ({
    openGuide: async (story?: string) => {
      opened.push(story);
      return "finished";
    },
  }),
}));

const { SiteFooter } = await import("../src/components/SiteFooter");
const { navState } = await import("../src/lib/navigation");
const { PRICE_CREDIT } = await import("../src/lib/coingeckoCredit");

vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
const roots: ReturnType<typeof createRoot>[] = [];
let leave: (() => void) | undefined;
afterEach(() => {
  act(() => {
    for (const root of roots.splice(0)) root.unmount();
  });
  leave?.();
  leave = undefined;
  opened.length = 0;
  document.body.innerHTML = "";
});

function footer(): HTMLElement {
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  roots.push(root);
  act(() => root.render(<SiteFooter />));
  return host;
}

const footerWords = () => footer().textContent ?? "";
const link = (host: HTMLElement, words: string) =>
  [...host.querySelectorAll<HTMLElement>("a, button")].find((el) => el.textContent === words);

describe("the footer", () => {
  it("credits CoinGecko for token prices in plain words, linked to its API page, with no logo", () => {
    const host = footer();
    const credit = link(host, "Price data by CoinGecko");
    expect(credit?.getAttribute("href")).toBe(PRICE_CREDIT.url);
    expect(credit?.getAttribute("target")).toBe("_blank");
    expect(credit?.getAttribute("rel")).toBe("noopener noreferrer");
    expect(host.querySelector('img[src*="coingecko"]')).toBeNull();
  });

  it("links the Terms on devnet, whatever the operator has approved", () => {
    const host = footer();
    expect(link(host, "Developers")?.getAttribute("href")).toBe("/developers/checkout");
    expect(link(host, "Terms")?.getAttribute("href")).toBe("/terms");
    expect(link(host, "Risks")?.getAttribute("href")).toBe("/terms#risks");
  });

  it("drawn as on mainnet, leaves the Terms and the Risks out until the operator approves them", () => {
    leave = navState.standFor("/", "mainnet");
    const words = footerWords();
    expect(words).toContain("How it works");
    expect(words).not.toContain("Terms");
    expect(words).not.toContain("Risks");
    expect(words).not.toContain("Developers");
  });

  it("says what Kasor is and that it is independent", () => {
    const words = footerWords();
    expect(words).toContain("Trading card Packs for token communities.");
    expect(words).toContain("Kasor is an independent app.");
  });

  it("the Network group is Solana's logo alone, on devnet and drawn as on mainnet: no network is named", () => {
    for (const network of [undefined, "mainnet"] as const) {
      act(() => {
        leave = navState.standFor("/", network);
      });
      const host = footer();
      expect(host.querySelector('.foot-network [role="img"]')?.getAttribute("aria-label")).toBe("Solana");
      expect(host.querySelector(".foot-network .foot-links")?.textContent).toBe("");
      expect(host.textContent).not.toMatch(/devnet|mainnet|Test money/);
      act(() => leave?.());
    }
  });

  it("links the two destinations", () => {
    const host = footer();
    expect(link(host, "Packs")?.getAttribute("href")).toBe("/");
    expect(link(host, "Predictions")).toBeUndefined();
    expect(link(host, "Your Cards")?.getAttribute("href")).toBe("/cards");
  });

  it("one How it works link, opening the overview of every story", () => {
    const host = footer();
    expect(
      [...host.querySelectorAll("button")].filter((b) => b.textContent?.startsWith("How it works")),
    ).toHaveLength(1);
    act(() => link(host, "How it works")?.click());
    expect(opened).toEqual([undefined]);
  });

  it("the X link goes to Kasor's account in a new tab, with a name a screen reader can say", () => {
    const x = footer().querySelector<HTMLAnchorElement>('a[href="https://x.com/kasorapp"]');
    expect(x?.textContent).toBe("X");
    expect(x?.target).toBe("_blank");
    expect(x?.rel).toContain("noopener");
  });

  it("each group is a list under its own heading", () => {
    const host = footer();
    const headings = [...host.querySelectorAll("h2")].map((h) => h.textContent);
    expect(headings).toEqual(["Product", "Learn", "Network"]);
    for (const h of host.querySelectorAll("h2"))
      expect(host.querySelector(`[aria-labelledby="${h.id}"]`)?.tagName).toBe("UL");
  });
});
