import { readFileSync } from "node:fs";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { SegIndicator, Segmented } from "../src/components/Segmented";

const css = readFileSync(new URL("../src/app/globals.css", import.meta.url), "utf8");

describe("the sliding indicator", () => {
  const opts = [
    { value: "1H", label: "1H" },
    { value: "1D", label: "1D" },
  ];

  it("is not drawn before the first measure: the server render keeps the chosen choice filled by itself", () => {
    const html = renderToStaticMarkup(
      <Segmented label="Range" value="1D" options={opts} onChange={() => {}} />,
    );
    expect(html).not.toContain("seg-indicator");
    expect(html).not.toContain("seg-js");
    expect(html).toContain('class="seg-c on"');
  });

  it("starts on the very next frame (ease-out, not in-out) and jumps under reduced motion", () => {
    expect(css).toMatch(
      /\.seg-indicator\.slide,\s*\.market-ring\.slide \{\s*transition:\s*transform var\(--dur-slide\) var\(--ease-out\)/,
    );
    expect(css).toMatch(
      /\.seg-indicator\.slide \.seg-ink \{\s*transition: transform var\(--dur-slide\) var\(--ease-out\)/,
    );
    expect(css).toMatch(
      /prefers-reduced-motion: reduce\) \{\s*\.seg-indicator\.slide,\s*\.market-ring\.slide,\s*\.seg-indicator\.slide \.seg-ink \{\s*transition: none/,
    );
  });

  it("colours the labels by the pill itself: a dark copy inside it, moved back by exactly as much as the pill moves", () => {
    const html = renderToStaticMarkup(
      <SegIndicator box={{ x: 52, y: 4, w: 44, h: 34, cw: 150, ch: 42 }} animate options={opts} />,
    );
    expect(html).toContain("transform:translate(52px, 4px)");
    expect(html).toContain("transform:translate(-52px, -4px)");
    expect(html).toContain("width:150px");
    expect(html.match(/class="seg-c"/g)).toHaveLength(2);
    // the real buttons keep their light label when chosen; only the copy in the pill is dark
    expect(css).toMatch(/\.seg-js \.seg-c\.on \{\s*background: transparent;\s*color: var\(--ink\)/);
    expect(css).toMatch(/\.seg-ink \.seg-c \{[^}]*color: var\(--on-accent\)/);
  });

  it("moves the pill before the screen's own change renders: the change is a transition", () => {
    const src = readFileSync(new URL("../src/components/Segmented.tsx", import.meta.url), "utf8");
    expect(src).toMatch(
      /setPending\(next\);\s*\/\/[^\n]*\n\s*startTransition\(\(\) => \{\s*onChange\(next\);\s*setPending\(undefined\);/,
    );
  });

  it("Perps and Predictions: the old panel fades out under the switch before the new one comes in", () => {
    const ticket = readFileSync(new URL("../src/components/TradeTicket.tsx", import.meta.url), "utf8");
    expect(css).toMatch(/\.ticket-controls\.panel-out > :not\(:first-child\) \{\s*opacity: 0/);
    expect(ticket).toContain("value={chosenTab}");
    expect(ticket).toContain('chosenTab !== tab ? " panel-out" : ""');
  });

  it("dims the markets that are not chosen", () => {
    expect(css).toMatch(/\.market-chip:not\(\.on\) \{\s*opacity: 0\.7/);
  });
});
