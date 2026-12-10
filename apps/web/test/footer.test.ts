import { describe, expect, it } from "vitest";
import { PRODUCT_LINE } from "../src/lib/brand";
import { FOOTER_INDEPENDENT, footerGroups, X_URL } from "../src/lib/footer";

const labels = (groups: ReturnType<typeof footerGroups>, title: string) =>
  groups.find((g) => g.title === title)?.items.map((i) => i.label);

describe("the footer's link groups", () => {
  it("on devnet: Product, Learn and Network, in that order", () => {
    const groups = footerGroups({ terms: true });
    expect(groups.map((g) => g.title)).toEqual(["Product", "Learn", "Network"]);
    expect(groups.map((g) => g.id)).toEqual(["product", "learn", "network"]);
    expect(groups[0]?.items).toEqual([
      { kind: "screen", label: "Packs", href: "/" },
      { kind: "screen", label: "Predictions", href: "/predictions" },
      { kind: "screen", label: "Your Cards", href: "/cards" },
    ]);
    expect(groups[1]?.items).toEqual([
      { kind: "story", label: "How it works: Borrow", story: "borrow" },
      { kind: "story", label: "How it works: Predictions", story: "predictions" },
      { kind: "story", label: "How it works: Pack Split", story: "split" },
      { kind: "screen", label: "Risks", href: "/terms#risks" },
      { kind: "screen", label: "Terms", href: "/terms" },
      { kind: "screen", label: "Developers", href: "/developers/checkout" },
    ]);
    expect(groups[2]?.items).toEqual([{ kind: "chain", label: "Solana" }]);
  });

  it("the Network group names no network: Solana's logo alone, with no devnet or mainnet word", () => {
    const words = footerGroups({ terms: true })
      .flatMap((g) => g.items.map((i) => i.label))
      .join(" ");
    expect(words).not.toMatch(/devnet|mainnet|test money/i);
  });

  it("where the Terms page is not available, Risks and Terms are left out and the stories stay", () => {
    expect(labels(footerGroups({ terms: false }), "Learn")).toEqual([
      "How it works: Borrow",
      "How it works: Predictions",
      "How it works: Pack Split",
      "Developers",
    ]);
  });

  it("the X link goes to Kasor's own account, not to x.com itself (the hosted run of 2026-12-04)", () => {
    expect(X_URL).toBe("https://x.com/kasorapp");
  });

  it("no word the app never shows, and no partner named", () => {
    const words = [
      PRODUCT_LINE,
      FOOTER_INDEPENDENT,
      ...footerGroups({ terms: true }).flatMap((g) => [g.title, ...g.items.map((i) => i.label)]),
    ].join(" ");
    expect(words).not.toMatch(
      /forfeit|pNFT|\bCore\b|Metaplex|\bDraw\b|Reclaim|simulated|Collector Crypt|Jupiter|Phoenix/i,
    );
    expect(FOOTER_INDEPENDENT).toBe("Kasor is an independent app.");
    expect(PRODUCT_LINE).toBe("The financial layer for trading card packs.");
  });
});
