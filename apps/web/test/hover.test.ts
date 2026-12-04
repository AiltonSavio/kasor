import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const css = readFileSync(new URL("../src/app/globals.css", import.meta.url), "utf8");

const hoverSelectors = [...css.matchAll(/([^{}]+)\{/g)]
  .map((m) => m[1] ?? "")
  .filter((s) => s.includes(":hover"))
  .join("\n");

const PRESSABLE = [
  ".btn",
  ".outcome-btn",
  ".predict-row",
  ".tab",
  ".dot",
  ".seg-c",
  ".quick-pick",
  ".market-chip",
  ".back-arrow",
  ".info-btn",
  ".dialog-x",
  ".card-lightbox-close",
  ".link",
  ".menu-item",
  ".explorer-icon",
  ".yours-row",
  ".yours-stretch",
  ".card-zoom-hit",
  ".amount-slider",
  ".carousel-viewport",
  ".pack-title-link",
  "a:not([class])",
  ".story-x",
  ".split-card",
  ".mk-open",
];

const STILL = [".wordmark", ".wordmark-seal"];

describe("on a desktop, everything pressable answers the pointer", () => {
  it.each(STILL)("%s has no hover style at all", (cls) => {
    const named = hoverSelectors.split("\n").filter((sel) => sel.includes(cls));
    expect(named).toEqual([]);
  });

  it.each(PRESSABLE)("%s has a hover state", (cls) => {
    expect(hoverSelectors).toContain(cls);
  });

  it.each([".seg-c.on:hover", ".quick-pick.on:hover", ".tab.on:hover", ".dot.on:hover"])(
    "the selected control %s answers the pointer too",
    (sel) => {
      expect(hoverSelectors).toContain(sel);
    },
  );

  it("a selected segment or market brightens the indicator drawn over it", () => {
    expect(hoverSelectors).toContain(".segmented-c:has(.seg-c.on:hover:not(:disabled)) .seg-indicator");
    expect(hoverSelectors).toContain(".market-chips:has(.market-chip.on:hover) .market-ring");
  });

  it("a row of Yours washes behind the pointer, on top of its Card lifting", () => {
    expect(hoverSelectors).toContain(".yours-row:hover::before");
    expect(hoverSelectors).toContain(".yours-sold:has(.yours-stretch:hover)::before");
  });

  it("the Pack Split card fans its three Cards out, and a market card lifts its picture", () => {
    expect(hoverSelectors).toContain(".split-card:hover:not(:active) .split-card-slab:nth-child(1)");
    expect(hoverSelectors).toContain(".split-card:hover:not(:active) .split-card-slab:nth-child(3)");
    expect(hoverSelectors).toContain(".mk:has(.mk-open:hover:not(:disabled, :active)) .mk-pic > *");
  });

  it("hover lives behind a real pointer, and movement only without reduced motion", () => {
    expect(css).toContain("@media (hover: hover) and (pointer: fine) {");
    expect(css).toContain(
      "@media (hover: hover) and (pointer: fine) and (prefers-reduced-motion: no-preference) {",
    );
  });

  it("every button takes one light wash, flat, and a press always wins over the hover", () => {
    expect(css).toMatch(/\.btn:hover:not\(:disabled, :active\) \{\s*background: color-mix/);
    expect(css).not.toMatch(/\.btn[^{]*::after \{[^}]*linear-gradient/);
  });

  it("anything focusable without its own ring still shows a brass focus ring", () => {
    expect(css).toMatch(
      /:where\(\s*button,\s*a\[href\],\s*input,[^{]*\):focus-visible \{\s*outline: 2px solid var\(--brass\);/,
    );
  });
});
