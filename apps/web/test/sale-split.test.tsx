import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { SoldRow } from "../src/components/SoldRow";
import { SoldView } from "../src/components/SoldView";
import { saleSplit } from "../src/lib/saleSplit";
import { withData } from "./helpers/dataRoot";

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
      withData(<SoldView card="c" name="Nidorino" price={21_250_000n} received={5_160_000n} />),
    );
    const words = text(html);
    expect(words).toContain("Sold for $21.25");
    expect(words).not.toContain("Sold for $5.16");
    expect(words).toMatch(/Loan repaid \u2212\$16\.09/);
    expect(words).toMatch(/Paid to you \$5\.16/);
    expect(html).toContain('aria-label="Back to Your Cards"');
  });

  it("keeps the transaction link in the list and receipt while the confirmed sale's payout is unread", () => {
    const signature =
      "5UJFX1VSSLjxeSSTcEZdnuRgDY8S9BJa6eLRbFZ6oaZ8mMvMbTPA7G6m7M3f1s8S66D4he39WQa8SSGsvibdcV72";
    const row = renderToStaticMarkup(
      withData(<SoldRow row={{ card: "c", name: "Slowbro", at: 1, signature }} />),
    );
    const receipt = renderToStaticMarkup(
      withData(
        <SoldView card="c" name="Slowbro" received={undefined} receipt={{ signature, network: "devnet" }} />,
      ),
    );
    for (const html of [row, receipt]) {
      expect(text(html)).toMatch(/Payout amount unavailable/i);
      expect(html).toContain(`/tx/${signature}`);
      expect(text(html)).not.toMatch(/Paid to you|\$0/);
    }
  });

  it("a direct Sell lists no Loan line", () => {
    const words = text(
      renderToStaticMarkup(withData(<SoldView card="c" name="Slowbro" received={51_000_000n} />)),
    );
    expect(words).toContain("Sold for $51");
    expect(words).not.toContain("Loan repaid");
    expect(words).toMatch(/Paid to you \$51/);
  });
});
