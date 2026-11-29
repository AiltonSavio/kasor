// Ailton, 2026-11-26: "when I open the pack, there's a small glow that goes on top of the card. Can you remove that?" It was a
// sprite and a point light in the pack's open mouth. QA, 2026-11-27 (defect 7): a bright point at the seal's upper right while
// the pack waits (the hint dot ending its sweep past the corner) and at the strip's end while it tears (the seam's thread of
// light). No light sits on the pack while it is sealed or tearing; the words above it carry the hint.
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const scene = readFileSync(new URL("../src/components/rip3d/rip-scene.ts", import.meta.url), "utf8");

describe("no light on the pack", () => {
  it("draws no hint dot and no thread of light along the seal", () => {
    expect(scene).not.toMatch(/\bhintDot\b/);
    expect(scene).not.toMatch(/this\.seam\b/);
    expect(scene).not.toMatch(/\bspill/);
  });
  it("makes glow sprites only for the burst and the Card: the pack carries its sheets, the strip and the burst's pieces", () => {
    const sprites = [...scene.matchAll(/=\s*sprite\(/g)].length;
    expect(sprites).toBe(2); // impactGlow (the flash as the pack bursts) and cardGlow (behind the rising Card)
    expect(scene).toMatch(/this\.pack\.add\(this\.front\.mesh, this\.back\.mesh, this\.strip\.mesh\);/);
    expect(scene).toMatch(/this\.pack\.add\(this\.fragments\.group, this\.impactGlow\);/);
  });
  it("no point light sits at the tear line", () => {
    const lights = [...scene.matchAll(/new THREE\.PointLight\(/g)].length;
    expect(lights).toBe(1); // the edge light that rims the slab as it rises
    expect(scene).not.toMatch(/PointLight[^;]*TEAR_Y|TEAR_Y[^;]*PointLight/);
  });
});
