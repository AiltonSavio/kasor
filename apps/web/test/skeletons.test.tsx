import { readFileSync } from "node:fs";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { PackPageSkeleton, PacksSkeleton } from "../src/components/PackSkeletons";
import {
  CardScreenSkeleton,
  ChartSkeleton,
  GridSkeleton,
  SoldSkeleton,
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
      [renderToStaticMarkup(<PackPageSkeleton />), "Finding the pack"],
      [renderToStaticMarkup(<SoldSkeleton lines={3} />), "Opening your Card"],
    ];
    for (const [html, words] of cases) {
      expect(html).toContain('aria-busy="true"');
      expect(html).toContain(`role="status">${words}<`);
      expect(html).toContain('class="sk');
    }
  });

  it("reserves the Split button after Rip at home and between the stage and tabs on the pack page", () => {
    const home = renderToStaticMarkup(<PacksSkeleton />);
    expect(home.match(/class="split-card"/g)).toHaveLength(1);
    expect(home.indexOf("rip sk-btn")).toBeLessThan(home.indexOf("split-card"));
    const page = renderToStaticMarkup(<PackPageSkeleton />);
    expect(page.match(/class="split-card"/g)).toHaveLength(1);
    for (const html of [home, page]) {
      expect(html).toContain("Split this pack");
      expect(html).toContain("Seats from");
    }
    expect(page.indexOf("pack-stage")).toBeLessThan(page.indexOf("split-card"));
    expect(page.indexOf("split-card")).toBeLessThan(page.indexOf("pack-tabs"));
    expect(renderToStaticMarkup(<PackPageSkeleton showSplit={false} />)).not.toContain("split-card");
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

describe("a skeleton is drawn in the loaded screen's own boxes, so nothing moves when the data arrives", () => {
  const classes = (html: string) =>
    new Set([...html.matchAll(/class="([^"]+)"/g)].flatMap((m) => m[1]?.split(" ") ?? []));

  it("the main page: carousel, pack info, Rip button and odds tiles, with no tabs and no cards (ticket 123)", () => {
    const c = classes(renderToStaticMarkup(<PacksSkeleton />));
    for (const name of [
      "chips-row",
      "chips",
      "sk-chip",
      "carousel",
      "carousel-item",
      "vault-pack",
      "dots",
      "pack-info",
      "pack-title",
      "pack-facts",
      "pack-borrow",
    ]) {
      expect(c).toContain(name);
    }
    for (const name of ["rip", "inside-line", "odds-tile", "odds-pct"]) {
      expect(c).toContain(name);
    }
    for (const name of ["pack-tabs", "tabs", "card-grid", "grid-slab"]) {
      expect(c).not.toContain(name);
    }
  });

  it("Your Cards: a chip per shelf when the last visit had several, and no token line for one shelf", () => {
    const chips = (html: string) => html.split('class="yours-token"').length - 1;
    expect(chips(renderToStaticMarkup(<YoursSkeleton shape={[1, 2, 4]} />))).toBe(3);
    const one = renderToStaticMarkup(<YoursSkeleton shape={[3]} />);
    expect(one).not.toContain("yours-tokens");
    expect(renderToStaticMarkup(<YoursSkeleton />)).not.toContain("yours-tokens");
  });

  it("Your Cards: the worth and a token line, then a shelf per saved count of Cards, with no lending tiles", () => {
    const html = renderToStaticMarkup(<YoursSkeleton shape={[1, 2]} />);
    const c = classes(html);
    for (const name of [
      "yours-totals",
      "yours-worth",
      "yours-tokens",
      "shelf",
      "shelf-head",
      "shelf-cards",
      "shelf-card",
      "shelf-slab",
      "shelf-text",
    ])
      expect(c).toContain(name);
    for (const label of ["Cards value", "You owe", "Positions"]) expect(html).not.toContain(label);
    expect(html.match(/class="shelf"/g)).toHaveLength(2);
    expect(html.match(/class="shelf-card"/g)).toHaveLength(3);
  });

  it("Your Cards: Carla's unfinished Purchase stands under the totals while her Cards load, as it will once they have", () => {
    const html = renderToStaticMarkup(
      <YoursSkeleton shape={[1]} banners={<p className="yours-banner">Your Punch pack is paid.</p>} />,
    );
    const totals = html.indexOf('class="yours-totals"');
    const banner = html.indexOf('class="yours-banner"');
    const shelf = html.indexOf('class="shelf"');
    expect(totals).toBeGreaterThan(-1);
    expect(banner).toBeGreaterThan(totals);
    expect(shelf).toBeGreaterThan(banner);
    const beforeBanner = html.slice(html.lastIndexOf("<div", html.indexOf('aria-busy="true"')), banner);
    const opened = beforeBanner.match(/<div/g)?.length ?? 0;
    const closed = beforeBanner.match(/<\/div>/g)?.length ?? 0;
    expect(opened, "the banner is outside the busy region, which a screen reader may skip").toBe(closed);
  });

  it("a Card: the slab in the treasury, as the loaded screen draws it, with the back arrow and the name under it, the Buyback Price and its sale rows, the facts and the tiers", () => {
    const html = renderToStaticMarkup(<CardScreenSkeleton label="Opening your Card" />);
    const c = classes(html);
    for (const name of [
      "card-page",
      "card-page-slab",
      "treasury",
      "inspect-slab",
      "glow-slab",
      "owned-side",
      "owned-head",
      "card-title",
      "owned-sale",
      "owned-sale-head",
      "sale-row",
      "owned-facts",
    ]) {
      expect(c).toContain(name);
    }
    for (const name of ["owned-section", "tier-tile"]) expect(c).toContain(name);
    for (const name of ["action-bar", "window-tile", "stat-row", "floor"]) expect(c).not.toContain(name);
    expect(html).toContain('aria-label="Back to Your Cards"');
  });

  it("a word still being read is as tall as the text around it: an inline block sized in em, in a line of its own element", () => {
    const css = readFileSync(new URL("../src/app/globals.css", import.meta.url), "utf8");
    expect(css).toMatch(/\.sk\.sk-line \{\s*display: inline-block;[^}]*height: 0\.78em;/);
    expect(renderToStaticMarkup(<Tile label="Entry price" loading value="" />)).toMatch(
      /<span class="sk-text"><span class="sk sk-line sk-value"/,
    );
  });

  it("a tile's content can never be wider than the tile: its one column is the tile's width, whatever is in it", () => {
    const css = readFileSync(new URL("../src/app/globals.css", import.meta.url), "utf8");
    const tile = css.match(/\n\.stat-tile \{([^}]*)\}/)?.[1] ?? "";
    expect(tile).toMatch(/display: grid;/);
    expect(tile).toMatch(/grid-template-columns: minmax\(0, 1fr\);/);
    expect(css).toMatch(/\.sk\.sk-line \{[^}]*max-width: 100%;/);
  });

  it("'Still loading' floats over the page instead of pushing it down", () => {
    const css = readFileSync(new URL("../src/app/globals.css", import.meta.url), "utf8");
    expect(css).toMatch(/\.sk-still \{\s*position: fixed;/);
  });
});
