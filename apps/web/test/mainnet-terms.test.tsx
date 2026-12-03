// @vitest-environment happy-dom
// Ticket 50 review: on a mainnet build (not only the devnet one the suite runs as, where the declared terms equal the spec's),
// the Terms and How it works state mainnet's terms. The Terms page reads the Config on the server and keeps the declared
// terms when the read fails; How it works starts from the declared terms.
import { act } from "react";
import { createRoot } from "react-dom/client";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const NAMES = {
  product: "Kasor",
  operator: "Operator",
  email: "hello@example.com",
  vault: "Collector Crypt",
  venue: "Jupiter",
};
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
vi.mock("../src/components/GuideLink", () => ({ GuideLink: () => null }));

beforeEach(() => {
  vi.resetModules();
  vi.stubEnv("NEXT_PUBLIC_NETWORK", "mainnet");
  // a mainnet build is always given its RPC (src/lib/rpcSetting.ts)
  vi.stubEnv("NEXT_PUBLIC_RPC_URL", "https://rpc.example");
  read = () => new Promise(() => {});
});
afterEach(() => vi.unstubAllEnvs());

const words = (html: string) => html.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ");

describe("a mainnet build", () => {
  it("the Terms' own default is mainnet's declared Config: 90%, 1%, $35 a Loan, $100 in all", async () => {
    const { mainnetTerms } = await import("../src/lib/termsText");
    const text = mainnetTerms(NAMES)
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
    const html = words(renderToStaticMarkup(await page.default()));
    expect(html).toContain("at most 95% of the buyback price");
    expect(html).toContain("A fee of 0.5% of the amount you borrow");
    expect(html).toContain("A Loan is capped at $50 and all Loans together at $200.");
  });

  it("the Terms page keeps mainnet's declared Config when the read fails", async () => {
    read = () => Promise.reject(new Error("The Config could not be read"));
    const page = await import("../src/app/terms/page");
    const html = words(renderToStaticMarkup(await page.default()));
    expect(html).toContain("at most 90% of the buyback price");
    expect(html).toContain("A Loan is capped at $35 and all Loans together at $100.");
  });

  it("How it works opens on 90%, $35 a Loan", async () => {
    (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
    HTMLDialogElement.prototype.showModal ??= function (this: HTMLDialogElement) {
      this.setAttribute("open", "");
    };
    const { GuideStory } = await import("../src/components/GuideProvider");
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
