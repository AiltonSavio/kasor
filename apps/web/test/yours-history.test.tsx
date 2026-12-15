import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { YoursHistory } from "../src/components/YoursHistory";

const sold = {
  card: "FoxCard11111111111111111111111111111111111",
  name: "Cinder Fox PSA 9",
  refund: "36200000",
  at: 1,
  signature: "SaneSig1111111111111111111111111111111111111111111111111111111111111111111111111111111",
};

describe("Carla's sold Cards", () => {
  it("fold under Sold history, closed, with each sale's payout and its receipt", () => {
    const html = renderToStaticMarkup(<YoursHistory sold={[sold]} />);
    expect(html).toMatch(/<details class="yours-history">/);
    expect(html).toMatch(/<summary[^>]*>Sold history<span class="yours-count">1<\/span>/);
    expect(html).toContain("Sold for $36.20");
    expect(html).toContain(sold.signature);
  });

  it("draw nothing before her first sale", () => {
    expect(renderToStaticMarkup(<YoursHistory sold={[]} />)).toBe("");
  });
});

describe("a sold token Card in Sold history", () => {
  it("says what she received in the sold screen's words", () => {
    const html = renderToStaticMarkup(
      <YoursHistory
        sold={[
          {
            ...sold,
            refund: "11900000",
            sale: {
              token: { mint: "Pengu11111111111111111111111111111111111111", symbol: "PENGUIN" },
              got: { kind: "token", amount: "7812000000", decimals: 6, signature: "w" },
            },
          },
        ]}
      />,
    );
    expect(html).toContain(
      'Received <span class="token-amount">7,812 <span class="token-icon-ticker">PENGUIN</span></span>',
    );
    expect(html).toContain("From 11.90 USDC");
  });
});
it("keeps the exact rehearsal in Sold history with the rounded sale", () => {
  const html = renderToStaticMarkup(
    <YoursHistory
      sold={[
        {
          ...sold,
          refund: "11747000",
          sale: {
            token: { mint: "p", symbol: "PUNCH" },
            got: { kind: "token", rehearsed: true, amount: "1634123000", decimals: 3 },
          },
        },
      ]}
    />,
  );
  expect(html).toContain(
    'Received <span class="token-amount">1,634,123 <span class="token-icon-ticker">PUNCH</span></span>',
  );
  expect(html).toContain("From 11.75 USDC");
});
it("rounds a plain sold row to two decimals too", () => {
  const html = renderToStaticMarkup(
    <YoursHistory
      sold={[
        { ...sold, refund: "11747000" },
        { ...sold, card: "other", refund: "12000000" },
      ]}
    />,
  );
  expect(html).toContain("Sold for $11.75");
  expect(html).toContain("Sold for $12.00");
});

it("draws the token's logo as Your Cards has read it, on a sale that kept only its ticker", () => {
  const html = renderToStaticMarkup(
    <YoursHistory
      tokens={{ p: { name: "Punch", symbol: "PUNCH", image: "https://coins.example/punch.png" } }}
      sold={[
        {
          ...sold,
          refund: "11747000",
          sale: {
            token: { mint: "p", symbol: "PUNCH" },
            got: { kind: "token", amount: "1634123000", decimals: 3, signature: "s".repeat(88) },
          },
        },
      ]}
    />,
  );
  expect(html).toContain(
    '1,634,123 <img class="token-icon" src="https://coins.example/punch.png" alt="PUNCH"/>',
  );
});
