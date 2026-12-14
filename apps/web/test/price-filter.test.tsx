import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { PriceFilter, priceCounts } from "@/components/PriceFilter";

// Ana looks at the Pokémon Packs: two at $25, one at $50, none at $100 (the $100 Pack is One Piece).
const PRICES = [25, 50, 100];
const POKEMON = [{ price: 25 }, { price: 25 }, { price: 50 }];

const render = (value?: number) =>
  renderToStaticMarkup(
    <PriceFilter prices={PRICES} value={value} packs={POKEMON} onChange={() => undefined} />,
  );

const row = (html: string, words: string) =>
  html.match(
    new RegExp(
      `<button[^>]*price-filter-row[^>]*><span>${words.replace("$", "\\$")}</span>[\\s\\S]*?</button>`,
    ),
  )?.[0];

describe("the price filter", () => {
  it("counts the Packs at each price, and all of them for Any price", () => {
    expect([...priceCounts(POKEMON, PRICES)]).toEqual([
      [undefined, 3],
      [25, 2],
      [50, 1],
      [100, 0],
    ]);
  });

  it("is a button with no select, and shows no price beside the chips", () => {
    const html = render(50);
    expect(html).not.toContain("<select");
    const button = html.match(/<button[^>]*price-filter-open[\s\S]*?<\/button>/)?.[0] ?? "";
    expect(button).toContain('aria-label="Filter by price, $50 chosen"');
    expect(button).toContain('aria-haspopup="dialog"');
    expect(button).not.toContain("$50<");
  });

  it("marks a chosen price with the button's dot only", () => {
    expect(render(50)).toContain('class="price-filter-dot"');
    expect(render()).not.toContain("price-filter-dot");
    expect(render()).toContain('aria-label="Filter by price"');
  });

  it("lists Any price, then every price with its count", () => {
    const html = render();
    expect(row(html, "Any price")).toContain("3 Packs");
    expect(row(html, "$25")).toContain("2 Packs");
    expect(row(html, "$50")).toContain("1 Pack<");
    expect(row(html, "$100")).toContain("0 Packs");
    expect(html.indexOf(">Any price<")).toBeLessThan(html.indexOf(">$25<"));
  });

  it("disables a price with no Pack, unless it is the one chosen", () => {
    expect(row(render(), "$100")).toContain("disabled");
    expect(row(render(), "$25")).not.toContain("disabled");
    expect(row(render(100), "$100")).not.toContain("disabled");
  });

  it("marks the chosen row pressed", () => {
    expect(row(render(50), "$50")).toContain('aria-pressed="true"');
    expect(row(render(50), "Any price")).toContain('aria-pressed="false"');
    expect(row(render(), "Any price")).toContain('aria-pressed="true"');
  });
});
