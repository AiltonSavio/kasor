import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

// Ticket 101: the light sweep ("S4 · Foil") is one effect, defined once in globals.css and switched on by <Button sweep> and
// <SweepText>. The browser half (it moves where applied, holds still under reduced motion, one per screen) is check-motion.mjs.

const css = readFileSync(new URL("../src/app/globals.css", import.meta.url), "utf8");

/** The body of `@keyframes <name>`, with its nested braces. */
function keyframes(name: string): string {
  const at = css.indexOf(`@keyframes ${name} {`);
  if (at < 0) return "";
  let depth = 0;
  for (let i = css.indexOf("{", at); i < css.length; i++) {
    if (css[i] === "{") depth++;
    else if (css[i] === "}" && --depth === 0) return css.slice(at, i + 1);
  }
  return "";
}

/** The rules inside every `@media (prefers-reduced-motion: reduce)` block. */
const reducedBlocks = [...css.matchAll(/@media \(prefers-reduced-motion: reduce\) \{([\s\S]*?)\n\}/g)]
  .map((m) => m[1] ?? "")
  .join("\n");

describe("the light sweep (ticket 101)", () => {
  it("moves the button's foil by a transform only, so it never repaints the page under it", () => {
    const frames = keyframes("sweep-foil");
    expect(frames, "no @keyframes sweep-foil").not.toBe("");
    const properties = [...frames.matchAll(/([a-z-]+)\s*:/g)].map((m) => m[1]);
    expect(new Set(properties)).toEqual(new Set(["transform"]));
  });

  it("holds both the button and the words still under reduced motion", () => {
    expect(reducedBlocks).toMatch(/\.btn\.primary\.sweep::before[^{]*\{[^}]*animation:\s*none/);
    expect(reducedBlocks).toMatch(/\.sweep-text[^{]*\{[^}]*animation:\s*none/);
  });

  it("is quieter than the canvas: one pass in about 9 s", () => {
    expect(css).toMatch(/animation:\s*sweep-foil 9s linear infinite/);
    expect(css).toMatch(/animation:\s*sweep-foil-text 9s linear infinite/);
  });

  it("a dialog's button takes the sweep: the page's main action under an open dialog is flat, the one in the dialog is not", () => {
    const flat = [...css.matchAll(/([^{}]+)\{[^}]*content:\s*none/g)].map((m) => m[1] ?? "").join(",");
    expect(flat).toContain("html.dialog-open .btn.primary.sweep:not(dialog *)::before");
  });

  it("waits under the rip, and the words wait under a dialog", () => {
    const paused = [...css.matchAll(/([^{}]+)\{[^}]*animation-play-state:\s*paused/g)]
      .map((m) => m[1] ?? "")
      .join(",");
    expect(paused).toContain(".rip-page[inert] .btn.primary.sweep::before");
    expect(paused).toContain(".rip-page[inert] .sweep-text");
    expect(paused).toContain("html.dialog-open .sweep-text:not(dialog *)");
  });

  it("the words' band loops with no seam: one pass moves exactly one tile of a 260% background", () => {
    const frames = keyframes("sweep-foil-text");
    const [from, to] = [...frames.matchAll(/background-position:\s*(-?[\d.]+)%/g)].map((m) => Number(m[1]));
    // a background 2.6 widths wide moves 1.6 widths per 100%; one tile is 2.6 widths
    expect(((from ?? 0) - (to ?? 0)) * 1.6).toBeCloseTo(260, 5);
  });
});
