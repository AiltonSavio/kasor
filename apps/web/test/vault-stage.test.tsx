// The main page and a pack's own page stand the pack on one stage (Ailton, 2026-11-26: the pack page was "plain black and dull"):
// the overhead spotlight, the blurred vault door, the pack's own light and the floor, from one component so they cannot drift.
import { readFileSync } from "node:fs";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { VaultStage } from "../src/components/VaultStage";
import { stageGlow } from "../src/lib/carousel";

describe("the vault stage", () => {
  it("draws the door, the floor, the spotlight and the pack's light behind what stands on it", () => {
    const html = renderToStaticMarkup(
      <VaultStage className="pack-stage" glow={[95, 174, 132]}>
        <span className="on-stage" />
      </VaultStage>,
    );
    for (const layer of ["stage-door", "stage-floor", "vault-beam", "stage-light"])
      expect(html).toContain(layer);
    expect(html.indexOf("stage-light")).toBeLessThan(html.indexOf("on-stage"));
    expect(html).toContain("rgba(95,174,132,0.5)");
  });

  it("the pack's light is the one gradient the carousel paints", () => {
    expect(stageGlow([1, 2, 3])).toBe(
      "radial-gradient(closest-side at 50% var(--glow-y), rgba(1,2,3,0.5), rgba(1,2,3,0.16) 55%, rgba(1,2,3,0) 100%)",
    );
  });

  it("is the stage of the carousel, of the pack page and of the pack page's skeleton", () => {
    for (const file of ["PackCarousel.tsx", "PackDetailScreen.tsx", "Skeletons.tsx"]) {
      const src = readFileSync(new URL(`../src/components/${file}`, import.meta.url), "utf8");
      expect(src).toContain("<VaultStage");
    }
  });

  it("a pack's own page has no spotlight; the main page keeps its own", () => {
    const html = renderToStaticMarkup(
      <VaultStage className="pack-stage" spotlight={false} glow={[1, 2, 3]}>
        <span />
      </VaultStage>,
    );
    expect(html).not.toContain("vault-beam");
    for (const layer of ["stage-door", "stage-floor", "stage-light"]) expect(html).toContain(layer);
    for (const file of ["PackDetailScreen.tsx", "Skeletons.tsx"]) {
      const src = readFileSync(new URL(`../src/components/${file}`, import.meta.url), "utf8");
      expect(src).toMatch(/<VaultStage className="pack-stage" spotlight=\{false\}/);
    }
    const carousel = readFileSync(new URL("../src/components/PackCarousel.tsx", import.meta.url), "utf8");
    expect(carousel).not.toContain("spotlight={false}");
  });
});
