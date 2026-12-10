import { describe, expect, it } from "vitest";
import { footerGroups } from "../src/lib/footer";
import { hiddenOn } from "../src/lib/hidden";
import { navItems } from "../src/lib/navigation";
import { offeredSelection, ticketKinds, ticketOffered } from "../src/lib/offers";
import { defaultPerps, defaultPredictions } from "../src/lib/ticketAddress";

const page = (hide: string | null) => ({ getAttribute: () => hide });

describe("what a page hides", () => {
  it("on devnet is read from the mark the Worker left on the page", () => {
    expect(hiddenOn("devnet", page("predictions"))).toEqual(["predictions"]);
    expect(hiddenOn("devnet", page(null))).toEqual([]);
    expect(hiddenOn("devnet", page("perps"))).toEqual(["perps"]);
    expect(hiddenOn("devnet", page("something-else"))).toEqual([]);
    expect(hiddenOn("devnet", undefined)).toEqual([]);
  });

  it("on mainnet always holds prediction markets, with the country's mark beside them", () => {
    expect(hiddenOn("mainnet", page(null))).toEqual(["predictions"]);
    expect(hiddenOn("mainnet", page("predictions"))).toEqual(["predictions"]);
    expect(hiddenOn("mainnet", page("perps"))).toEqual(["predictions", "perps"]);
  });
});

describe("where prediction markets are hidden", () => {
  const hidden = ["predictions"] as const;

  it("the navigation has no Predictions destination", () => {
    expect(navItems("/", [...hidden]).map((i) => i.label)).toEqual(["Packs", "Your Cards"]);
    expect(navItems("/").map((i) => i.label)).toEqual(["Packs", "Predictions", "Your Cards"]);
  });

  it("the footer links neither the screen nor its story", () => {
    const labels = footerGroups({ terms: true, hidden: [...hidden] }).flatMap((g) =>
      g.items.map((i) => i.label),
    );
    expect(labels.filter((l) => /predict/i.test(l))).toEqual([]);
    expect(labels).toContain("Packs");
    expect(
      footerGroups({ terms: true })
        .flatMap((g) => g.items.map((i) => i.label))
        .filter((l) => /predict/i.test(l)),
    ).not.toEqual([]);
  });

  it("the Borrow sheet offers Perps only, whatever the address asked for", () => {
    expect(ticketKinds([...hidden])).toEqual(["perps"]);
    expect(ticketKinds([])).toEqual(["perps", "predictions"]);
    expect(offeredSelection(defaultPredictions, [...hidden])).toEqual(defaultPerps);
    expect(offeredSelection(defaultPerps, [...hidden])).toBe(defaultPerps);
    expect(offeredSelection(defaultPredictions, [])).toBe(defaultPredictions);
  });
});

describe("where perps trades are hidden", () => {
  const hidden = ["perps"] as const;

  it("the navigation and the footer keep every screen", () => {
    expect(navItems("/", [...hidden]).map((i) => i.label)).toEqual(["Packs", "Predictions", "Your Cards"]);
    expect(footerGroups({ terms: true, hidden: [...hidden] })).toEqual(footerGroups({ terms: true }));
  });

  it("the Borrow sheet offers Predictions only, whatever the address asked for", () => {
    expect(ticketKinds([...hidden])).toEqual(["predictions"]);
    expect(offeredSelection(defaultPerps, [...hidden])).toEqual(defaultPredictions);
    expect(offeredSelection({ tab: "perps", market: "BTC", side: "short" }, [...hidden])).toEqual(
      defaultPredictions,
    );
    expect(offeredSelection(defaultPredictions, [...hidden])).toBe(defaultPredictions);
  });
});

describe("whether a ticket can open", () => {
  it("refuses a trade only when no kind is left to trade, and always opens a seat", () => {
    const none = ["perps", "predictions"] as const;
    expect(ticketOffered([...none])).toBe(false);
    expect(ticketOffered([...none], "perps")).toBe(false);
    expect(ticketOffered([...none], "predictions")).toBe(false);
    expect(ticketOffered([...none], "seat")).toBe(true);
    expect(ticketOffered(["perps"])).toBe(true);
    expect(ticketOffered([])).toBe(true);
  });
});
