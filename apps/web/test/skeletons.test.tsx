import { readFileSync } from "node:fs";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import {
  CardScreenSkeleton,
  ChartSkeleton,
  GridSkeleton,
  PacksSkeleton,
  YoursSkeleton,
} from "../src/components/Skeletons";
import { TicketChart } from "../src/components/TicketChart";
import { Tile } from "../src/components/Tile";

describe("loading skeletons", () => {
  it("each is busy, says what it waits for, and draws only decoration", () => {
    const cases: [string, string][] = [
      [renderToStaticMarkup(<PacksSkeleton />), "Finding packs"],
      [renderToStaticMarkup(<CardScreenSkeleton label="Opening your Card" />), "Opening your Card"],
      [renderToStaticMarkup(<YoursSkeleton />), "Reading your Cards"],
      [renderToStaticMarkup(<GridSkeleton />), "Loading"],
      [renderToStaticMarkup(<ChartSkeleton />), "Loading the price history"],
    ];
    for (const [html, words] of cases) {
      expect(html).toContain('aria-busy="true"');
      expect(html).toContain(`role="status">${words}<`);
      expect(html).toContain('class="sk');
    }
  });

  it("the chart shows a block of its own height while a range or market is read, never nothing", () => {
    const html = renderToStaticMarkup(<TicketChart chart={{ status: "loading" }} label="SOL price, 1W" />);
    expect(html).toContain("sk-chart-box");
    expect(html).not.toContain("<svg");
  });

  it("a figure still being read is a shimmer in the tile, not a dash", () => {
    const html = renderToStaticMarkup(<Tile label="Entry price" loading value="" />);
    expect(html).toContain("sk-value");
  });

  it("the shimmer stands still under reduced motion", () => {
    const css = readFileSync(new URL("../src/app/globals.css", import.meta.url), "utf8");
    expect(css).toMatch(/prefers-reduced-motion: reduce\) \{\s*\.sk \{\s*animation: none;/);
  });
});
