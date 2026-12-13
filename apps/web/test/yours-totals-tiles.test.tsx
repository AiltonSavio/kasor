import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { YoursTotals } from "../src/components/YoursTotals";

const PUNCH = "PunchMint1111111111111111111111111111111111";
const tokens = { [PUNCH]: { symbol: "PUNCH" } };
const text = (html: string) =>
  html
    .replace(/<[^>]+>/g, " ")
    .replace(/\s+/g, " ")
    .replaceAll(" ", " ");

describe("Your Cards' totals", () => {
  it("shows Carla the collection's value and no You owe or Positions tile when she has no Loan and no position", () => {
    const html = renderToStaticMarkup(
      <YoursTotals
        totals={{
          value: 238_230_000n,
          byToken: [{ token: PUNCH, cards: 1, value: 12_230_000n, about: 3714 }],
        }}
        tokens={tokens}
      />,
    );
    expect(text(html)).toContain("$238.23");
    expect(html).not.toContain("You owe");
    expect(html).not.toContain("Positions");
  });

  it("says, per token, how many Cards came from it and about what they are worth in it", () => {
    const html = renderToStaticMarkup(
      <YoursTotals
        totals={{
          value: 312_230_000n,
          byToken: [
            { token: PUNCH, cards: 3, value: 12_230_000n, about: 3714.2 },
            { token: null, cards: 1, value: 300_000_000n },
          ],
        }}
        tokens={tokens}
      />,
    );
    const t = text(html);
    expect(t).toMatch(/PUNCH.*3 Cards.*\$12\.23.*about 3,714 PUNCH/);
    expect(t).toMatch(/USDC.*1 Card\b.*\$300\.00/);
  });

  it("keeps Ben's You owe and Positions tiles when he has a Loan and a position", () => {
    const t = text(
      renderToStaticMarkup(
        <YoursTotals
          totals={{ value: 238_230_000n, owed: 84_840_000n, positions: -3_100_000n, byToken: [] }}
          tokens={{}}
        />,
      ),
    );
    expect(t).toContain("You owe $84.84");
    expect(t).toMatch(/Positions\s*−\$3\.10|−\$3\.10\s*Positions/);
  });
});
