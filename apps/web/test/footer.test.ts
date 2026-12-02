// Ticket 125: the footer is laid out from one list of link groups. The list differs by network (the Network group) and by
// whether the Terms page exists (Risks and Terms are on that page, so they leave with it).
import { describe, expect, it } from "vitest";
import { PRODUCT_LINE } from "../src/lib/brand";
import { FOOTER_INDEPENDENT, footerGroups, X_URL } from "../src/lib/footer";

const labels = (groups: ReturnType<typeof footerGroups>, title: string) =>
  groups.find((g) => g.title === title)?.items.map((i) => i.label);

describe("the footer's link groups", () => {
  it("on devnet: Product, Learn and Network, in that order", () => {
    const groups = footerGroups({ network: "devnet", terms: true });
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
    ]);
    expect(groups[2]?.items).toEqual([
      { kind: "note", label: "Solana devnet" },
      { kind: "note", label: "Test money only" },
    ]);
  });

  it("on mainnet: the same Product and Learn, and a Network group that names mainnet with no test-money note", () => {
    const devnet = footerGroups({ network: "devnet", terms: true });
    const mainnet = footerGroups({ network: "mainnet", terms: true });
    expect(mainnet.slice(0, 2)).toEqual(devnet.slice(0, 2));
    expect(mainnet[2]?.items).toEqual([{ kind: "note", label: "Solana mainnet" }]);
  });

  it("where the Terms page is not available, Risks and Terms are left out and the stories stay", () => {
    for (const network of ["devnet", "mainnet"] as const) {
      expect(labels(footerGroups({ network, terms: false }), "Learn")).toEqual([
        "How it works: Borrow",
        "How it works: Predictions",
        "How it works: Pack Split",
      ]);
    }
  });

  it("the X link goes to x.com until Kasor has an account", () => {
    expect(X_URL).toBe("https://x.com");
  });

  it("no word the app never shows, and no partner named", () => {
    const words = [
      PRODUCT_LINE,
      FOOTER_INDEPENDENT,
      ...(["devnet", "mainnet"] as const).flatMap((network) =>
        footerGroups({ network, terms: true }).flatMap((g) => [g.title, ...g.items.map((i) => i.label)]),
      ),
    ].join(" ");
    expect(words).not.toMatch(
      /forfeit|pNFT|\bCore\b|Metaplex|\bDraw\b|Reclaim|simulated|Collector Crypt|Jupiter|Phoenix/i,
    );
    expect(FOOTER_INDEPENDENT).toBe("Kasor is an independent app.");
  });
});
