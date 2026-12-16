import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const css = readFileSync(new URL("../src/app/globals.css", import.meta.url), "utf8");
const ticket = readFileSync(new URL("../src/components/TradeTicket.tsx", import.meta.url), "utf8");

describe("the trade screen has one layout", () => {
  it("uses the same columns at desktop widths", () => {
    expect(css).toMatch(/\.ticket-grid \{\s*grid-template-columns: minmax\(0, 1fr\) 540px;/);
    expect(ticket).not.toContain("useWide");
  });
});

describe("the Card screen on a desktop", () => {
  it("shows a moderate Card (at most 340 px wide; the large one is the lightbox) with room above for its ribbon", () => {
    expect(css).toMatch(/--slab-w: clamp\(240px, calc\(\(100svh - 330px\) \* 0\.597\), 340px\);/);
    expect(css).toMatch(
      /:is\(\.glow-slab\.has-ring, :is\(\.card-zoom, \.sold-stage\):has\(> \.glow-slab\.has-ring\)\) \{\s*margin-top: calc\(var\(--slab-w\) \* 0\.26\);/,
    );
  });
});
