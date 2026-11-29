import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { SoldView } from "../src/components/SoldView";
import { saleSplit } from "../src/lib/saleSplit";

const text = (html: string) =>
  html
    .replace(/<[^>]+>/g, " ")
    .replace(/\s+/g, " ")
    .trim();

describe("a sold Card says what it sold for and where the money went", () => {
  it("a sale that repaid a Loan: $25 insured at 85% sold for $21.25, $16.09 repaid the Loan, $5.16 to the Player", () => {
    expect(saleSplit({ price: 21_250_000n, received: 5_160_000n })).toEqual({
      price: 21_250_000n,
      repaid: 16_090_000n,
      received: 5_160_000n,
    });
  });

  it("a direct Sell has no Loan: the Player received the whole price", () => {
    expect(saleSplit({ received: 51_000_000n })).toEqual({
      price: 51_000_000n,
      repaid: 0n,
      received: 51_000_000n,
    });
  });

  it("a sale that did not cover the Loan repaid all of its price and left nothing", () => {
    expect(saleSplit({ price: 10_000_000n, received: 0n })).toEqual({
      price: 10_000_000n,
      repaid: 10_000_000n,
      received: 0n,
    });
  });

  it("the badge carries the sale price, never the Player's remainder, and the split is listed", () => {
    const html = renderToStaticMarkup(
      <SoldView card="c" name="Nidorino" price={21_250_000n} received={5_160_000n} />,
    );
    const words = text(html);
    expect(words).toContain("Sold for $21.25");
    expect(words).not.toContain("Sold for $5.16");
    expect(words).toMatch(/Loan repaid \u2212\$16\.09/);
    expect(words).toMatch(/You received \$5\.16/);
    expect(html).toContain('aria-label="Back to Your Cards"');
  });

  it("a direct Sell lists no Loan line", () => {
    const words = text(renderToStaticMarkup(<SoldView card="c" name="Slowbro" received={51_000_000n} />));
    expect(words).toContain("Sold for $51");
    expect(words).not.toContain("Loan repaid");
    expect(words).toMatch(/You received \$51/);
  });
});
