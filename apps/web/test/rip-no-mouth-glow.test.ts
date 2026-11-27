// Ailton, 2026-11-26: "when I open the pack, there's a small glow that goes on top of the card. Can you remove that?" It was a
// sprite and a point light in the pack's open mouth. The pack carries only the tear's own cues: the hint dot before a tear and
// the thread of light under the finger while it tears.
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const scene = readFileSync(new URL("../src/components/rip3d/rip-scene.ts", import.meta.url), "utf8");

describe("no glow in the pack's open mouth", () => {
  it("the pack holds only the tear's cues: the hint dot and the seam", () => {
    expect(scene).toMatch(/this\.pack\.add\(this\.hintDot, this\.seam\);/);
    expect(scene).not.toMatch(/\bspill/);
  });
  it("no point light sits at the tear line", () => {
    const lights = [...scene.matchAll(/new THREE\.PointLight\(/g)].length;
    expect(lights).toBe(1); // the edge light that rims the slab as it rises
    expect(scene).not.toMatch(/PointLight[^;]*TEAR_Y|TEAR_Y[^;]*PointLight/);
  });
});
