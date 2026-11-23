import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { YoursList } from "../src/components/YoursList";
import { betRow, longRow, owned, shortRow } from "./fixtures/yours-rows";

const NOW = 1_795_448_000n;
const html = (rows: Parameters<typeof YoursList>[0]["rows"]) =>
  renderToStaticMarkup(<YoursList rows={rows} now={NOW} nowDate={new Date("2026-11-23T16:00:00Z")} />);

describe("Your Cards, drawn", () => {
  it("shows the three sections in order with their counts", () => {
    const out = html([owned, longRow, shortRow, betRow]);
    const perp = out.indexOf("On a perp");
    const bet = out.indexOf("On a prediction market");
    const own = out.indexOf("Owned");
    expect(perp).toBeGreaterThan(-1);
    expect(perp).toBeLessThan(bet);
    expect(bet).toBeLessThan(own);
    expect(out).toContain(`On a perp<span class="yours-count">2</span>`);
    expect(out).toContain(`On a prediction market<span class="yours-count">1</span>`);
    expect(out).toContain(`Owned<span class="yours-count">1</span>`);
  });
  it("leaves out a section with no rows", () => {
    const out = html([owned]);
    expect(out).toContain("Owned");
    expect(out).not.toContain("On a perp");
    expect(out).not.toContain("On a prediction market");
  });
  it("shows a long with its arrow, word, signed Profit, Owed and Deadline, and a green sparkline", () => {
    const out = html([longRow]);
    expect(out).toContain("Long 5x");
    expect(out).toContain("BTC");
    expect(out).toContain("Profit");
    expect(out).toContain("+$8.40");
    expect(out).toContain("Owed $84.84");
    expect(out).toContain("glow-profit");
    expect(out).toContain("spark-profit");
    expect(out).toContain("16m 40s");
  });
  it("shows a short with its word, Loss and minus sign, and a red glow and sparkline", () => {
    const out = html([shortRow]);
    expect(out).toContain("Short 5x");
    expect(out).toContain("ETH");
    expect(out).toContain("Loss");
    expect(out).toContain("−$3.10");
    expect(out).toContain("glow-loss");
    expect(out).toContain("spark-loss");
  });
  it("shows an owned Card with its grade, Kept and the Buyback Window left, and no glow", () => {
    const out = html([owned]);
    expect(out).toContain("PSA 10");
    expect(out).toContain("Kept");
    expect(out).toContain("2d 0h left");
    expect(out).not.toContain("glow-profit");
    expect(out).not.toContain("glow-loss");
  });
  it("shows a prediction-market position with its question and outcome (fixture only)", () => {
    const out = html([betRow]);
    expect(out).toContain("On a prediction market");
    expect(out).toContain("BTC above $100k on Friday");
    expect(out).toContain("Yes");
    expect(out).toContain("+$4.60");
  });
  it("links each row to its Card", () => {
    expect(html([longRow])).toContain(`href="/cards/${longRow.card}"`);
  });
});
