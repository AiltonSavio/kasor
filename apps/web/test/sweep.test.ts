import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const css = readFileSync(new URL("../src/app/globals.css", import.meta.url), "utf8");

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

  it("holds the button still under reduced motion", () => {
    expect(reducedBlocks).toMatch(/\.btn\.primary\.sweep::before[^{]*\{[^}]*animation:\s*none/);
  });

  it("is quieter than the canvas: one pass in about 9 s", () => {
    expect(css).toMatch(/animation:\s*sweep-foil 9s linear infinite/);
  });

  it("a dialog's button takes the sweep: the page's main action under an open dialog is flat, the one in the dialog is not", () => {
    const flat = [...css.matchAll(/([^{}]+)\{[^}]*content:\s*none/g)].map((m) => m[1] ?? "").join(",");
    expect(flat).toContain("html.dialog-open .btn.primary.sweep:not(dialog *)::before");
  });

  it("waits under the rip", () => {
    const paused = [...css.matchAll(/([^{}]+)\{[^}]*animation-play-state:\s*paused/g)]
      .map((m) => m[1] ?? "")
      .join(",");
    expect(paused).toContain(".rip-page[inert] .btn.primary.sweep::before");
  });
});
