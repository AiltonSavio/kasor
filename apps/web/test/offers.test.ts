import { describe, expect, it } from "vitest";
import { footerGroups } from "../src/lib/footer";
import { hiddenOn } from "../src/lib/hidden";
import { navItems } from "../src/lib/navigation";
import { borrowUses, offeredSelection, ticketKinds } from "../src/lib/offers";
import { defaultPerps, defaultRip } from "../src/lib/ticketAddress";

const page = (hide: string | null) => ({ getAttribute: () => hide });

describe("what a page hides", () => {
  it("on devnet is read from the mark the Worker left on the page", () => {
    expect(hiddenOn("devnet", page(null))).toEqual([]);
    expect(hiddenOn("devnet", page("perps"))).toEqual(["perps"]);
    expect(hiddenOn("devnet", page("something-else"))).toEqual([]);
    expect(hiddenOn("devnet", undefined)).toEqual([]);
  });

  it("on mainnet keeps all five choices hidden with or without a country mark", () => {
    const hidden = ["perps", "predictions", "borrow", "split", "checkout"];
    expect(hiddenOn("mainnet", page(null))).toEqual(hidden);
    expect(hiddenOn("mainnet", page("perps"))).toEqual(hidden);
    expect(borrowUses(hiddenOn("mainnet", undefined))).toBe("");
  });
});

describe("where perps trades are offered", () => {
  it("the navigation has no Predictions destination", () => {
    expect(navItems("/").map((i) => i.label)).toEqual(["Home", "Tokens", "Your Cards", "Your communities"]);
  });

  it("the footer links neither the screen nor its story", () => {
    const labels = footerGroups({ nav: navItems("/"), terms: true }).flatMap((g) =>
      g.items.map((i) => i.label),
    );
    expect(labels.filter((l) => /predict/i.test(l))).toEqual([]);
    expect(labels).toContain("Home");
  });

  it("the Borrow sheet offers Perps only, whatever the address asked for", () => {
    expect(ticketKinds([])).toEqual(["perps"]);
    expect(offeredSelection(defaultPerps, [])).toBe(defaultPerps);
  });
});

describe("where perps trades are hidden", () => {
  const hidden = ["perps"] as const;

  it("the footer and navigation agree on both destinations", () => {
    const product = footerGroups({ nav: navItems("/"), terms: true }).find((g) => g.id === "product");
    expect(product?.items.map((item) => item.label)).toEqual(navItems("/").map((item) => item.label));
  });

  it("the Borrow sheet offers Rip again only, whatever the address asked for", () => {
    expect(ticketKinds([...hidden])).toEqual([]);
    expect(offeredSelection(defaultPerps, [...hidden])).toEqual(defaultRip);
    expect(offeredSelection({ tab: "perps", market: "BTC", side: "short" }, [...hidden])).toEqual(defaultRip);
  });
});

describe("where no kind of trade is left (Canada and the UK on mainnet)", () => {
  const none = ["perps"] as const;

  it("the Borrow sheet opens on Rip again, whatever trade the address asked for", () => {
    expect(ticketKinds([...none])).toEqual([]);
    expect(offeredSelection(defaultPerps, [...none])).toEqual(defaultRip);
    expect(offeredSelection({ tab: "rip", pack: "pokemon_25" }, [...none])).toEqual({
      tab: "rip",
      pack: "pokemon_25",
    });
  });
});

describe("what the Card's Borrow button says it is for", () => {
  it("names each use left to the visitor, Rip again always last", () => {
    expect(borrowUses([])).toBe("to trade or rip again");
    expect(borrowUses(["perps"])).toBe("to rip again");
  });
});
