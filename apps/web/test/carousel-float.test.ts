// Only the packs in sight float (2026-11-27): thirty packs bobbing at once, most of them hidden, kept Chromium making and dropping
// thousands of DOM nodes every few seconds, enough to fail Bombadil's dom_nodes bound on the main page.
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const css = readFileSync(new URL("../src/app/globals.css", import.meta.url), "utf8");
const carousel = readFileSync(new URL("../src/components/PackCarousel.tsx", import.meta.url), "utf8");

describe("packs out of sight do not float", () => {
  it("the carousel marks a pack it has faded out, and a marked pack has no float animation", () => {
    expect(carousel).toContain('el.classList.toggle("off-stage", s.opacity === 0);');
    expect(css).toMatch(/\.off-stage \.pack-float \{\s*animation: none;\s*\}/);
  });
});
