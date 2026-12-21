import { renderToStaticMarkup } from "react-dom/server";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { YoursList } from "../src/components/YoursList";
import { longRow, owned, shortRow } from "./fixtures/yours-rows";
import { withData } from "./helpers/dataRoot";

const NOW = 1_795_448_000n;
const html = (rows: Parameters<typeof YoursList>[0]["rows"]) =>
  renderToStaticMarkup(withData(<YoursList rows={rows} now={NOW} />));

beforeAll(() => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date("2026-11-23T16:00:00Z"));
});
afterAll(() => vi.useRealTimers());

describe("Your Cards, drawn", () => {
  it("shows the two sections in order with their counts", () => {
    const out = html([owned, longRow, shortRow]);
    const perp = out.indexOf("On a trade");
    const own = out.indexOf("Owned");
    expect(perp).toBeGreaterThan(-1);
    expect(perp).toBeLessThan(own);
    expect(out).toContain(`On a trade<span class="yours-count">2</span>`);
    expect(out).toContain(`Owned<span class="yours-count">1</span>`);
  });
  it("says what is owed and what the trade makes, a line each, and the time left to repay (QA P15)", () => {
    const text = html([longRow]).replace(/<[^>]+>/g, "");
    expect(text).toMatch(/BTC Long 5x Profit \+\$8\.40You owe \$84\.84/);
    expect(text).toContain("16m 40s to repay");
  });
  it("says a Deadline that passed, with nothing left to repay by", () => {
    const text = html([{ ...longRow, deadline: NOW - 1n }]).replace(/<[^>]+>/g, "");
    expect(text).toContain("Deadline passed");
    expect(text).not.toContain("to repay");
  });
  it("leaves out a section with no rows", () => {
    const out = html([owned]);
    expect(out).toContain("Owned");
    expect(out).not.toContain("On a trade");
    expect(out).not.toContain("On a prediction market");
  });
  it("shows a long with signed Profit, Owed and Deadline", () => {
    const out = html([longRow]);
    expect(out).toContain("Long 5x");
    expect(out).toContain("BTC");
    expect(out).toContain("Profit");
    expect(out).toContain("+$8.40");
    expect(out).toContain("glow-profit");
  });
  it("shows a short with Loss and the minus sign, and a red glow", () => {
    const out = html([shortRow]);
    expect(out).toContain("Short 5x");
    expect(out).toContain("ETH");
    expect(out).toContain("Loss");
    expect(out).toContain("−$3.10");
    expect(out).toContain("glow-loss");
  });
  it("shows an owned Card with its grade, Kept as quiet text and the window's countdown apart, and no glow", () => {
    const out = html([owned]);
    expect(out).toContain('<span class="lit-grade">PSA 10</span>');
    expect(out).toContain('<span class="lit-note">Kept</span>');
    expect(out.replace(/<[^>]+>/g, "")).toContain("2d 0h left to sell");
    expect(out).not.toContain("glow-profit");
    expect(out).not.toContain("glow-loss");
  });
  it("links each row to its Card", () => {
    expect(html([longRow])).toContain(`href="/cards/${longRow.card}"`);
  });
});

describe("the totals tiles use one money format (QA P15)", () => {
  it("shows Cards value, You owe and Positions in dollars and cents", async () => {
    const { readFileSync } = await import("node:fs");
    const src = readFileSync(new URL("../src/components/YoursTotals.tsx", import.meta.url), "utf8");
    expect(src).toContain("formatCents(totals.value)");
    expect(src).toContain("formatOwedCents(totals.owed)");
    expect(src).toContain("cents(positions < 0n ? -positions : positions)");
  });
});
