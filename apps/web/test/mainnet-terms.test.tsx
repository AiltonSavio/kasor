// @vitest-environment happy-dom
import { act } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { PHYSICAL_CARD_GUIDE } from "../src/lib/vaultPartner";
import { createRoot, withData } from "./helpers/dataRoot";

const NAMES = {
  product: "Kasor",
  operator: "Operator",
  email: "hello@example.com",
  venue: "Phoenix",
};
let lending = true;
vi.mock("../src/lib/siteOffers", () => ({
  offeredOn: (network: string) => ({ lending, perps: lending && network === "mainnet" }),
}));
let read: () => Promise<unknown>;
vi.mock("../src/lib/chain", () => ({ readLimits: () => read() }));
vi.mock("../src/lib/operator", () => ({
  TERMS_NAMES: NAMES,
  TERMS_AVAILABLE_NOW: {
    network: "mainnet",
    operatorName: "Operator",
    operatorEmail: "hello@example.com",
    approved: true,
  },
}));
vi.mock("../src/components/SiteHeader", () => ({ SiteHeader: () => null }));
vi.mock("../src/components/GuideLinks", () => ({ GuideLinks: () => null }));

beforeEach(() => {
  vi.resetModules();
  vi.stubEnv("NEXT_PUBLIC_NETWORK", "mainnet");
  read = () => new Promise(() => {});
  lending = true;
});
afterEach(() => vi.unstubAllEnvs());

const words = (html: string) => html.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ");

describe("a mainnet build", () => {
  it("the Terms' own default is mainnet's declared Config: 90%, 1%, $35 a Loan, $100 in all", async () => {
    const { mainnetTerms } = await import("../src/lib/termsText");
    const text = mainnetTerms(NAMES, { offered: { lending: true, perps: true } })
      .flatMap((s) => s.paragraphs)
      .join(" ");
    expect(text).toContain("at most 90% of the buyback price");
    expect(text).toContain("A fee of 1% of the amount you borrow");
    expect(text).toContain("A Loan is capped at $35 and all Loans together at $100.");
  });

  it("the Terms page states the Config it reads on the server, and is revalidated", async () => {
    const { SPEC_LIMITS } = await import("../src/lib/borrow");
    read = async () => ({
      limits: {
        ...SPEC_LIMITS,
        maxDrawBps: 9500,
        feeBps: 50,
        maxLoan: 50_000_000n,
        maxOutstanding: 200_000_000n,
      },
    });
    const page = await import("../src/app/terms/page");
    expect(page.revalidate).toBeGreaterThan(0);
    const html = words(renderToStaticMarkup(withData(await page.default())));
    expect(html).toContain("at most 95% of the buyback price");
    expect(html).toContain("A fee of 0.5% of the amount you borrow");
    expect(html).toContain("A Loan is capped at $50 and all Loans together at $200.");
  });

  it("the Terms page keeps mainnet's declared Config when the read fails", async () => {
    read = () => Promise.reject(new Error("The Config could not be read"));
    const page = await import("../src/app/terms/page");
    const html = words(renderToStaticMarkup(withData(await page.default())));
    expect(html).toContain("at most 90% of the buyback price");
    expect(html).toContain("A Loan is capped at $35 and all Loans together at $100.");
  });

  it("with no lending offered, the Terms page states no Loan, reads no Config and lists the token Pack risks", async () => {
    lending = false;
    let asked = false;
    read = async () => {
      asked = true;
      return new Promise(() => {});
    };
    const page = await import("../src/app/terms/page");
    const html = words(renderToStaticMarkup(withData(await page.default())));
    expect(asked).toBe(false);
    expect(html).not.toMatch(/borrow|Loan|Phoenix/);
    expect(html).toContain("What a token Pack is");
    expect(html).toContain("page or address");
    expect(html).toContain("wallet is shown in short form");
    expect(html).toContain("listed on that page for good and may be posted in that community’s groups");
    expect(html).toContain("The buyback is a promise");
    expect(html).toMatch(/A creator('|&#x27;)s page can change/);
  });

  it("lays each Terms section and each risk out as a numbered row, its title beside its words", async () => {
    lending = false;
    const page = await import("../src/app/terms/page");
    const doc = new DOMParser().parseFromString(
      renderToStaticMarkup(withData(await page.default())),
      "text/html",
    );
    const lists = [...doc.querySelectorAll("ol.defs")];
    const rows = (list: Element) =>
      [...list.querySelectorAll(":scope > li.def")].map((row) => ({
        number: row.querySelector(".def-num")?.textContent,
        title: row.querySelector(".def-title")?.textContent,
        hasWords: (row.querySelector(".def-text")?.textContent ?? "").length > 20,
      }));
    expect(lists).toHaveLength(2);
    const [terms, risks] = lists.map(rows);
    expect(terms.map((r) => r.title)).toEqual([
      "Who runs this",
      "What a token Pack is",
      "What it costs",
      "If a Pack is not opened",
      "Who may not use it",
      "Other terms that apply",
      "Privacy",
    ]);
    expect(risks.map((r) => `${r.number} ${r.title}`)).toEqual([
      "01 The buyback is a promise",
      "02 The vault can move or freeze a Card",
      "03 Most Cards are worth less than the Pack",
      "04 A refund for an unopened Pack is slow",
      "05 A token's price moves",
      "06 A swap can fail",
      "07 A creator's page can change",
    ]);
    expect([...terms, ...risks].every((r) => r.hasWords)).toBe(true);
    const shipped = doc.querySelector(`a[href="${PHYSICAL_CARD_GUIDE}"]`);
    expect(shipped?.textContent).toBe("How to have a Card shipped");
    expect(shipped?.closest("li.def")?.querySelector(".def-title")?.textContent).toBe("What a token Pack is");
    expect(doc.querySelector("h1")?.textContent).toBe("Terms");
    expect(doc.querySelector('a[href="#risks"]')?.textContent).toMatch(/Jump to Risks/);
    expect(doc.getElementById("risks")?.textContent).toBe("Risks");
  });

  it("on devnet, with no Terms to state, the page is Risks itself and offers no jump", async () => {
    lending = false;
    vi.stubEnv("NEXT_PUBLIC_NETWORK", "devnet");
    const page = await import("../src/app/terms/page");
    const doc = new DOMParser().parseFromString(
      renderToStaticMarkup(withData(await page.default())),
      "text/html",
    );
    const title = doc.querySelector("h1");
    expect(title?.textContent).toBe("Risks");
    expect(title?.id).toBe("risks");
    expect(doc.querySelector('a[href="#risks"]')).toBeNull();
    expect(doc.querySelectorAll("li.def")).toHaveLength(7);
  });

  it("How it works opens on 90%, $35 a Loan", async () => {
    (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
    HTMLDialogElement.prototype.showModal ??= function (this: HTMLDialogElement) {
      this.setAttribute("open", "");
    };
    const { GuideStory } = await import("../src/components/GuideStory");
    const host = document.createElement("div");
    document.body.append(host);
    const root = createRoot(host);
    await act(async () => root.render(<GuideStory purchase={false} startAt={2} onEnd={() => {}} />));
    const text = document.body.textContent?.replace(/\s+/g, " ") ?? "";
    expect(text).toContain("Borrow up to 90%");
    expect(text).toContain("at most $35 a Loan");
    expect(text).toContain("Up to $35");
    act(() => root.unmount());
    host.remove();
  });
});
