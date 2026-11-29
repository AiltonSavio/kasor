// Only the packs in sight float (2026-11-27): thirty packs bobbing at once, most of them hidden, kept Chromium making and dropping
// thousands of DOM nodes every few seconds, enough to fail Bombadil's dom_nodes bound on the main page.
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { floatMotion, floatMotionIn } from "../src/lib/floatMotion";

const css = readFileSync(new URL("../src/app/globals.css", import.meta.url), "utf8");
const carousel = readFileSync(new URL("../src/components/PackCarousel.tsx", import.meta.url), "utf8");

describe("packs out of sight do not float", () => {
  it("the carousel marks a pack it has faded out, and a marked pack has no float animation", () => {
    expect(carousel).toContain('el.classList.toggle("off-stage", s.opacity === 0);');
    expect(css).toMatch(/\.off-stage \.pack-float \{\s*animation: none;\s*\}/);
  });
});

// Ailton's Seeker, 2026-11-29: "there's a weird flickering on the image in the middle of the pack whenever it moves up and
// down". Measured on the Seeker (3 device pixels to a CSS pixel): the float moved the pack's layer through part-pixel offsets,
// where the browser draws it blended between two rows of pixels, so the engraving's fine lines lost up to 38% of their
// contrast and got it back at every whole pixel, about 18 times per bob. Moved by whole device pixels the detail stays
// constant (0.3% spread, against 47%); the pack's filter, its reflection and a layer of its own made no difference.
describe("the float moves a pack by whole device pixels", () => {
  /** The easing's stops as [output, input %]: `linear(0, 0 2.1%, 0.05556 2.1%, …, 1)`. */
  const stops = (easing: string) =>
    easing
      .slice("linear(".length, -1)
      .split(", ")
      .map((stop) => stop.split(" ").map((n) => Number.parseFloat(n)) as [number, number | undefined]);

  it("on the Seeker: from 2 px below to 4 px above in 18 jumps of one device pixel", () => {
    const motion = floatMotion(3);
    expect(motion?.from).toBe("2px");
    expect(motion?.to).toBe("-4px");
    const levels = [...new Set(stops(motion?.easing ?? "").map(([out]) => out))];
    expect(levels).toHaveLength(19);
    // every level is a whole number of device pixels along the 18 the pack travels
    for (const level of levels) expect(Math.abs(level * 18 - Math.round(level * 18))).toBeLessThan(0.001);
  });

  it("the pack rests on each pixel and jumps to the next: the easing only rises in jumps, at times that never go back", () => {
    const list = stops(floatMotion(3)?.easing ?? "");
    expect(list[0]).toEqual([0]);
    expect(list.at(-1)).toEqual([1]);
    const inner = list.slice(1, -1) as [number, number][];
    for (let i = 0; i < inner.length; i += 2) {
      const [before, after] = [inner[i], inner[i + 1]];
      expect(after?.[1]).toBe(before?.[1]);
      expect((after?.[0] ?? 0) - (before?.[0] ?? 0)).toBeCloseTo(1 / 18, 4);
      if (i > 0) expect(before?.[1]).toBeGreaterThan(inner[i - 1]?.[1] ?? 0);
    }
  });

  it("the bob keeps its ease: slow at both ends, quickest in the middle, the same going up as coming down", () => {
    const times = stops(floatMotion(3)?.easing ?? "")
      .slice(1, -1)
      .filter((_, i) => i % 2 === 0)
      .map(([, at]) => at ?? 0);
    const gaps = times.slice(1).map((t, i) => t - (times[i] ?? 0));
    expect(gaps[0]).toBeGreaterThan((gaps[8] ?? 0) * 1.5);
    expect(gaps.at(-1)).toBeGreaterThan((gaps[8] ?? 0) * 1.5);
    for (let i = 0; i < times.length; i++)
      expect((times[i] ?? 0) + (times[times.length - 1 - i] ?? 0)).toBeCloseTo(100, 2);
  });

  it("a ratio that is not whole: both ends and every jump are still whole device pixels, close to 6 px of travel", () => {
    const motion = floatMotion(2.625);
    const [from, to] = [Number.parseFloat(motion?.from ?? ""), Number.parseFloat(motion?.to ?? "")];
    expect(from * 2.625).toBeCloseTo(5, 6);
    expect(to * 2.625).toBeCloseTo(-11, 6);
    expect(from - to).toBeCloseTo(6.095, 2);
    expect(new Set(stops(motion?.easing ?? "").map(([out]) => out)).size).toBe(17);
  });

  it("where a device pixel is larger than half a CSS pixel, or the ratio is unknown, the float stays as it was", () => {
    for (const ratio of [1, 1.5, 1.99, 0, -2, Number.NaN, Number.POSITIVE_INFINITY, undefined])
      expect(floatMotion(ratio)).toBeUndefined();
    expect(floatMotion(2)).toBeDefined();
  });

  it("only where the browser knows the easing the jumps are written in: elsewhere it would fall back to ease, so nothing is set", () => {
    const knows = {
      supports: (property: string, value: string) =>
        property === "animation-timing-function" && value === "linear(0, 1)",
    };
    expect(floatMotionIn({ devicePixelRatio: 3, CSS: knows })).toEqual(floatMotion(3));
    // Safari before 17.2
    expect(floatMotionIn({ devicePixelRatio: 3, CSS: { supports: () => false } })).toBeUndefined();
    expect(floatMotionIn({ devicePixelRatio: 3 })).toBeUndefined();
    expect(floatMotionIn({ devicePixelRatio: 1, CSS: knows })).toBeUndefined();
  });

  it("the float takes its two ends and its easing from the carousel, and is the old bob without them", () => {
    expect(css).toMatch(
      /@keyframes float \{\s*from \{\s*transform: translateY\(var\(--float-from, 2px\)\);\s*\}\s*to \{\s*transform: translateY\(var\(--float-to, -4px\)\);\s*\}\s*\}/,
    );
    expect(css).toMatch(
      /\.pack-float \{\s*animation: float 5\.5s ease-in-out infinite alternate;\s*animation-timing-function: var\(--float-ease, ease-in-out\);\s*\}/,
    );
    expect(css).toMatch(/\.selected \.pack-float \{\s*animation-duration: 4\.2s;\s*\}/);
  });

  it("the carousel sets them for the screen's ratio, and again when the ratio changes", () => {
    expect(carousel).toContain("floatMotionIn(window)");
    expect(carousel).not.toMatch(/\bfloatMotion\(/);
    for (const name of ["--float-from", "--float-to", "--float-ease"])
      expect(carousel).toContain(`"${name}"`);
    expect(carousel).toMatch(/matchMedia\(`\(resolution: \$\{window\.devicePixelRatio\}dppx\)`\)/);
  });
});
