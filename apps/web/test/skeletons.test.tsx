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
    expect(css).toMatch(/prefers-reduced-motion: reduce\) \{\s*\.sk::after \{\s*animation: none;/);
  });
});

describe("a chart that is replaced by a new range", () => {
  it("keeps the old line on screen under the shimmer, then draws the new one in", async () => {
    const { chartLoadingFrom, CHART_LOADING } = await import("../src/lib/chartLoad");
    const points = [
      { time: 1, price: 1n },
      { time: 2, price: 2n },
    ];
    const loading = chartLoadingFrom({ status: "ready", points });
    expect(loading).toEqual({ status: "loading", previous: points });
    expect(chartLoadingFrom(loading)).toBe(loading);
    expect(chartLoadingFrom(CHART_LOADING)).toBe(CHART_LOADING);
    const html = renderToStaticMarkup(<TicketChart chart={loading} label="SOL price, 1W" />);
    expect(html).toContain("<svg");
    expect(html).toContain("sk-overlay");
    expect(html).not.toContain("chart-reveal");
    expect(renderToStaticMarkup(<TicketChart chart={{ status: "ready", points }} label="x" />)).toContain(
      "chart-reveal",
    );
  });

  it("the sweep runs six passes and then rests; loaded content fades in", () => {
    const css = readFileSync(new URL("../src/app/globals.css", import.meta.url), "utf8");
    expect(css).toMatch(/animation: sk-sweep 1\.4s linear 6;/);
    expect(css).toMatch(/\.content-in \{\s*animation: content-in var\(--dur-quick\)/);
  });
});

describe("a skeleton that has taken too long", () => {
  it("says nothing at first and waits about 8 s before it says 'Still loading' with a Retry", async () => {
    const { STILL_LOADING_MS } = await import("../src/components/Skeletons");
    expect(STILL_LOADING_MS).toBe(8000);
    for (const html of [
      renderToStaticMarkup(<PacksSkeleton />),
      renderToStaticMarkup(<YoursSkeleton />),
      renderToStaticMarkup(<GridSkeleton />),
      renderToStaticMarkup(<ChartSkeleton />),
    ]) {
      expect(html).not.toContain("Still loading");
    }
    const src = readFileSync(new URL("../src/components/Skeletons.tsx", import.meta.url), "utf8");
    expect(src).toContain("Still loading");
    expect(src).toContain("Retry");
  });
});
