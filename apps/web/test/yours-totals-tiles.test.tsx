import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { YoursTotals } from "../src/components/YoursTotals";

const PUNCH = "PunchMint1111111111111111111111111111111111";
const tokens = { [PUNCH]: { name: "Punch", symbol: "PUNCH", image: "https://img.example/punch.png" } };
const text = (html: string) =>
  html
    .replace(/<[^>]+>/g, " ")
    .replace(/\s+/g, " ")
    .replaceAll(" ", " ");

describe("Your Cards' totals", () => {
  it("shows Carla the collection's value in USDC and no You owe or Positions tile when she has no Loan and no position", () => {
    const html = renderToStaticMarkup(
      <YoursTotals
        totals={{
          value: 238_230_000n,
          byToken: [{ token: PUNCH, cards: 1, value: 12_230_000n }],
        }}
        tokens={tokens}
      />,
    );
    expect(text(html)).toMatch(/\$238\.23 USDC/);
    expect(html).not.toContain("You owe");
    expect(html).not.toContain("Positions");
  });

  it("names a lone token once: with one shelf there is no line per token, the shelf's heading names it", () => {
    const html = renderToStaticMarkup(
      <YoursTotals
        totals={{ value: 12_230_000n, byToken: [{ token: PUNCH, cards: 1, value: 12_230_000n }] }}
        tokens={tokens}
      />,
    );
    expect(html).not.toContain("Punch");
    expect(html).not.toContain("By token");
  });

  it("gives a chip per token with several: its mark, name, Cards and worth, linking to its shelf", () => {
    const html = renderToStaticMarkup(
      <YoursTotals
        totals={{
          value: 312_230_000n,
          byToken: [
            { token: PUNCH, cards: 3, value: 12_230_000n },
            { token: null, cards: 1, value: 300_000_000n },
          ],
        }}
        tokens={tokens}
      />,
    );
    const t = text(html);
    expect(t).toMatch(/Punch 3 Cards \$12\.23/);
    expect(t).toMatch(/USDC 1 Card \$300\.00/);
    expect(html).toContain('src="https://img.example/punch.png"');
    expect(html).toMatch(/<nav[^>]*aria-label="By token"/);
    const links = [...html.matchAll(/<a [^>]*href="([^"]+)"/g)].map((m) => m[1]);
    expect(links).toEqual([`#shelf-${PUNCH}`, "#shelf-usdc"]);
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
