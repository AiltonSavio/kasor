// Ailton, 2026-11-27: "also, should remove this light" (a cone of light under the pack page's facts, onto the pack's crimped top).
// That cone was the stage spotlight the pack page had from 220ccd0 until fc6182d removed it; his screenshot showed a page loaded
// before that commit. This keeps it gone: the spotlight image is painted only by the three beams that are meant to have it, and
// the pack page (and its skeleton) never draws the stage's beam.
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const css = readFileSync(new URL("../src/app/globals.css", import.meta.url), "utf8");
const src = (file: string) => readFileSync(new URL(`../src/components/${file}`, import.meta.url), "utf8");

describe("no spotlight over a pack's own page", () => {
  it("the spotlight image is painted only by the main page's stage beam, the wait's beam and How it works' beam", () => {
    const painters = [...css.matchAll(/([^{}]+)\{[^{}]*spot\.webp[^{}]*\}/g)].map((m) =>
      (m[1] ?? "").replace(/\/\*[\s\S]*?\*\//g, "").trim(),
    );
    expect(painters).toEqual([".vault-beam", ".card-wait-beam", ".story-beam"]);
  });

  it("the pack page and its skeleton stand on a stage without the beam", () => {
    expect(src("PackDetailScreen.tsx")).toMatch(/<VaultStage className="pack-stage" spotlight=\{false\}/);
    expect(src("Skeletons.tsx")).toMatch(/<VaultStage className="pack-stage" spotlight=\{false\}/);
    // the beam exists only inside VaultStage, behind its `spotlight` switch
    for (const file of ["PackDetailScreen.tsx", "PackScreen.tsx", "Skeletons.tsx", "PackCarousel.tsx"]) {
      expect(src(file)).not.toContain('className="vault-beam"');
    }
  });

  it("no stage rule draws light above a pack-page stage", () => {
    expect(css).not.toMatch(/\.pack-stage[^{]*(::before|::after|\.vault-beam)\s*\{/);
  });
});
