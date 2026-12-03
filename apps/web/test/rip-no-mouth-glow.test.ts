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
    expect(sprites).toBe(2);
    expect(scene).toMatch(/this\.pack\.add\(this\.front\.mesh, this\.back\.mesh, this\.strip\.mesh\);/);
    expect(scene).toMatch(/this\.pack\.add\(this\.fragments\.group, this\.impactGlow\);/);
  });
  it("no point light sits at the tear line", () => {
    const lights = [...scene.matchAll(/new THREE\.PointLight\(/g)].length;
    expect(lights).toBe(1);
    expect(scene).not.toMatch(/PointLight[^;]*TEAR_Y|TEAR_Y[^;]*PointLight/);
  });
});
