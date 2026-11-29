import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const css = readFileSync(new URL("../src/app/globals.css", import.meta.url), "utf8");

/** Every selector (the text before a `{`) that names :hover. */
const hoverSelectors = [...css.matchAll(/([^{}]+)\{/g)]
  .map((m) => m[1] ?? "")
  .filter((s) => s.includes(":hover"))
  .join("\n");

// What can be pressed on the app's screens, from an inventory of every button, link and control on them (round 20).
const PRESSABLE = [
  ".btn.primary",
  ".btn:not(.primary)",
  ".pill",
  ".btn-quiet",
  ".btn-long",
  ".btn-short",
  ".btn-place",
  ".outcome-btn",
  ".predict-row",
  ".header-cards",
  ".tab",
  ".dot",
  ".seg-c",
  ".quick-pick",
  ".market-chip",
  ".back-arrow",
  ".info-btn",
  ".dialog-x",
  ".card-lightbox-close",
  ".rip3d-skip",
  ".predict-back",
  ".link",
  ".link-btn",
  ".menu-item",
  ".explorer-icon",
  ".yours-row",
  ".yours-stretch",
  ".card-zoom-hit",
  ".amount-slider",
  ".carousel-viewport",
  "a:not([class])",
  ".story-x",
  ".story-back",
  ".chip",
];

/** Pressable but deliberately still under the pointer: the header's seal and "Kasor" (Ailton, 2026-11-26: "the logo on the top left
 * doesn't need to have a hover effect"). It keeps its keyboard focus ring. */
const STILL = [".wordmark", ".wordmark-seal"];

describe("on a desktop, everything pressable answers the pointer", () => {
  it.each(STILL)("%s has no hover style at all", (cls) => {
    const named = hoverSelectors.split("\n").filter((sel) => sel.includes(cls));
    expect(named).toEqual([]);
  });

  it.each(PRESSABLE)("%s has a hover state", (cls) => {
    expect(hoverSelectors).toContain(cls);
  });

  // QA, 2026-11-27 (defect 8): the selected segment, the selected 50%, the selected tab and the active dot stood still: every
  // hover rule for them said :not(.on). A selected segment or market is drawn by the indicator above it, so its hover is :has().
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

  it("hover lives behind a real pointer, and movement only without reduced motion", () => {
    expect(css).toContain("@media (hover: hover) and (pointer: fine) {");
    expect(css).toContain(
      "@media (hover: hover) and (pointer: fine) and (prefers-reduced-motion: no-preference) {",
    );
  });

  it("the brass buttons get a sweep of light, and a press always wins over the hover", () => {
    expect(css).toMatch(/\.btn\.primary:hover:not\(:disabled\)::after \{\s*transform: translateX\(120%\);/);
    expect(css).toMatch(/\.btn\.primary:hover:not\(:disabled, :active\)/);
  });

  it("anything focusable without its own ring still shows a brass focus ring", () => {
    expect(css).toMatch(
      /:where\(\s*button,\s*a\[href\],\s*input,[^{]*\):focus-visible \{\s*outline: 2px solid var\(--brass\);/,
    );
  });
});
