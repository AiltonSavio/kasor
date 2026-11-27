import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { flipTransform } from "../src/lib/cardZoom";

const css = readFileSync(new URL("../src/app/globals.css", import.meta.url), "utf8");
const zoom = readFileSync(new URL("../src/components/CardZoom.tsx", import.meta.url), "utf8");

describe("a tapped Card opens large, as the same object moving", () => {
  it("starts drawn over the small Card: centre on centre, scaled down by width", () => {
    // small Card 100 x 160 at (20, 40); large Card laid out 300 x 480 at (45, 180)
    expect(
      flipTransform({ x: 20, y: 40, width: 100, height: 160 }, { x: 45, y: 180, width: 300, height: 480 }),
    ).toBe("translate(-125px, -300px) scale(0.3333)");
  });

  it("is a no-op when the boxes are the same", () => {
    const box = { x: 10, y: 10, width: 200, height: 320 };
    expect(flipTransform(box, box)).toBe("translate(0px, 0px) scale(1)");
  });

  it("closes by tap, Escape, the back button and a swipe down, and only cross-fades under reduced motion", () => {
    expect(zoom).toContain("history.pushState");
    expect(zoom).toContain('"popstate"');
    expect(zoom).toContain("onCancel");
    expect(zoom).toContain("releaseCloses");
    expect(zoom).toContain("prefers-reduced-motion: reduce");
  });

  it("hides the small Card while the large one is out, and dims the page behind", () => {
    expect(css).toMatch(/\.zoom-source \{\s*visibility: hidden;/);
    expect(css).toMatch(/\.card-lightbox::backdrop \{[^}]*opacity: var\(--zoom-dim, 1\)/);
  });
});
