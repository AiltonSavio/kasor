import { readFileSync } from "node:fs";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { Segmented } from "../src/components/Segmented";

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

  it("slides with transform on the move curve in 200 ms, and jumps under reduced motion", () => {
    expect(css).toMatch(
      /\.seg-indicator\.slide,\s*\.market-ring\.slide \{\s*transition:\s*transform var\(--dur-quick\) var\(--ease-move\)/,
    );
    expect(css).toMatch(
      /prefers-reduced-motion: reduce\) \{\s*\.seg-indicator\.slide,\s*\.market-ring\.slide \{\s*transition: none/,
    );
  });

  it("dims the markets that are not chosen", () => {
    expect(css).toMatch(/\.market-chip:not\(\.on\) \{\s*opacity: 0\.7/);
  });
});
