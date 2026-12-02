// @vitest-environment happy-dom
// Ticket 122: the footer is drawn for the network the screen shows, so a `/dev` fixture can show it as on mainnet from a
// devnet server. A mainnet footer leaves the Terms out until the operator has approved them, as the layout did.
// Ticket 125: the footer draws the link groups of `lib/footer.ts`; each "How it works" link opens its own story.
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";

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

let leave: (() => void) | undefined;
afterEach(() => {
  leave?.();
  leave = undefined;
  opened.length = 0;
  document.body.innerHTML = "";
});

function footer(): HTMLElement {
  const host = document.createElement("div");
  document.body.append(host);
  act(() => createRoot(host).render(<SiteFooter />));
  return host;
}

const footerWords = () => footer().textContent ?? "";
const link = (host: HTMLElement, words: string) =>
  [...host.querySelectorAll<HTMLElement>("a, button")].find((el) => el.textContent === words);

describe("the footer", () => {
  it("links the Terms on devnet, whatever the operator has approved", () => {
    const host = footer();
    expect(link(host, "Terms")?.getAttribute("href")).toBe("/terms");
    expect(link(host, "Risks")?.getAttribute("href")).toBe("/terms#risks");
  });

  it("drawn as on mainnet, leaves the Terms and the Risks out until the operator approves them", () => {
    leave = navState.standFor("/", "mainnet");
    const words = footerWords();
    expect(words).toContain("How it works");
    expect(words).not.toContain("Terms");
    expect(words).not.toContain("Risks");
  });

  it("says what Kasor is, that it is independent, and which network it runs on", () => {
    const words = footerWords();
    expect(words).toContain("Rip card packs, borrow against the Cards you pull");
    expect(words).toContain("Kasor is an independent app.");
    expect(words).toContain("Solana devnet");
    expect(words).toContain("Test money only");
  });

  it("drawn as on mainnet, names mainnet and no test money", () => {
    leave = navState.standFor("/", "mainnet");
    const words = footerWords();
    expect(words).toContain("Solana mainnet");
    expect(words).not.toMatch(/devnet|Test money/);
  });

  it("links the three destinations", () => {
    const host = footer();
    expect(link(host, "Packs")?.getAttribute("href")).toBe("/");
    expect(link(host, "Predictions")?.getAttribute("href")).toBe("/predictions");
    expect(link(host, "Your Cards")?.getAttribute("href")).toBe("/cards");
  });

  it("each How it works link opens its own story", () => {
    const host = footer();
    for (const feature of ["Borrow", "Predictions", "Pack Split"])
      act(() => link(host, `How it works: ${feature}`)?.click());
    expect(opened).toEqual(["borrow", "predictions", "split"]);
  });

  it("the X link opens x.com in a new tab, with a name a screen reader can say", () => {
    const x = footer().querySelector<HTMLAnchorElement>('a[href="https://x.com"]');
    expect(x?.textContent).toBe("Kasor on X");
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
